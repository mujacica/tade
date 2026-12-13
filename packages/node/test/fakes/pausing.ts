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
 * A sandbox provider whose boxes can be paused, as gVisor's and Firecracker's
 * can: `none`'s boxes, which a paused one refuses to run anything in, as a
 * paused box's runtime does — so a node's idle pause is proved without a
 * container. Every pause and resume is counted.
 */
export class PausingBoxes implements SandboxProvider {
  readonly name = 'pausing'
  readonly capabilities: SandboxCapabilities
  readonly inner: NoneProvider
  readonly paused = new Set<string>()
  readonly pauses: string[] = []
  readonly resumes: string[] = []

  constructor(root: string) {
    this.inner = new NoneProvider({ root })
    const { pause: _, ...why } = this.inner.capabilities.why
    this.capabilities = { ...this.inner.capabilities, pause: true, why }
  }

  probe() {
    return this.inner.probe()
  }

  async create(spec: SandboxSpec): Promise<Sandbox> {
    return new PausingBox(this, await this.inner.create(spec))
  }

  async list(): Promise<SandboxInfo[]> {
    return (await this.inner.list()).map((info) => ({
      ...info,
      state: this.paused.has(info.id) ? 'paused' : info.state,
    }))
  }

  async reopen(id: string, secrets?: Readonly<Record<string, string>>): Promise<Sandbox | null> {
    const box = await this.inner.reopen(id, secrets)
    return box ? new PausingBox(this, box) : null
  }

  snapshots(): Promise<SnapshotInfo[]> {
    return this.inner.snapshots()
  }

  forget(snapshot: string): Promise<void> {
    return this.inner.forget(snapshot)
  }
}

class PausingBox implements Sandbox {
  private readonly fake: PausingBoxes
  private readonly box: Sandbox

  constructor(fake: PausingBoxes, box: Sandbox) {
    this.fake = fake
    this.box = box
  }

  get info(): SandboxInfo {
    return {
      ...this.box.info,
      state: this.fake.paused.has(this.box.info.id) ? 'paused' : 'running',
    }
  }

  exec(argv: readonly string[], options?: ExecOptions): Promise<Executed> {
    if (this.fake.paused.has(this.box.info.id))
      return Promise.resolve({
        code: 128,
        stdout: '',
        stderr: `cannot execute in container ${this.box.info.id} in state paused`,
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

  async pause(): Promise<void> {
    this.fake.paused.add(this.box.info.id)
    this.fake.pauses.push(this.box.info.id)
  }

  async resume(): Promise<void> {
    this.fake.paused.delete(this.box.info.id)
    this.fake.resumes.push(this.box.info.id)
  }

  restart(): Promise<void> {
    this.fake.paused.delete(this.box.info.id)
    return this.box.restart()
  }

  destroy(): Promise<void> {
    this.fake.paused.delete(this.box.info.id)
    return this.box.destroy()
  }
}
