import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { EventInput } from '@tade/core'
import { type EgressProxy, proxyEnv } from '@tade/egress'
import type { EnvironmentHeld, NodeAnswer, Prepare } from '@tade/protocol/node'
import { execStoppable, type Sandbox, type SandboxProvider } from '@tade/sandboxes-core'
import { checkOut, type Mirrors } from './checkout.ts'
import { ranOutput } from './output.ts'

// A project's environments on this node (design §14.2, phase 4): its
// dependencies installed once, proved by its own tests, and kept, so every
// task's box after is made from it rather than installing them again.
//
// **What an environment is, here**: two halves kept under one name, its hash
// (which the server works out from the blueprint and what it stands on, and
// this node never recomputes). The provider's snapshot of the box it was built
// in — its home and workdir, or the whole box (`capabilities.snapshot`) — and
// the checkout the install ran in, with whatever it wrote there (`node_modules`,
// a `.venv`), which is a folder of the node's, never in a snapshot. A task's box
// is made from the first (`SandboxSpec.from`) and handed a copy of the second
// moved onto its branch (`copyCheckout`).
//
// **Kept only where its tests passed.** A build that fails at an install line
// or at the test keeps nothing, and says where and the end of what it printed
// to whoever asked; the journal says only that it failed and where
// (`environment_built`), never the output.
//
// **No route, so no key and no subscription token is ever in a build's box**:
// it is given a way out only to the tunnels its blueprint names (`allow`), and
// none to a model. That is what makes a snapshot of it safe to keep — a memory
// snapshot holds every process's environment, and a box a subscription's
// token was handed to is never snapshotted.
//
// One build per environment at a time: a second `prepare` for one being built
// waits for that build and answers what it came to.

/** What the box an environment is built in is called: `env-` and its hash, cut to a box's length. */
export const buildBoxOf = (hash: string) => `env-${hash.slice(0, 24)}`

/** What its snapshot is called. */
export const snapshotOf = (hash: string) => `env-${hash.slice(0, 40)}`

/** What a node holds of one environment, beside its checkout (`environment.json`). */
type Kept = EnvironmentHeld & { task: string }

export interface EnvironmentsOptions {
  home: string
  provider: SandboxProvider
  proxy: EgressProxy
  mirrors: Mirrors
  /** The way out a box with no route needs: its relay started, as a task's box's is. */
  relay: (box: Sandbox, port: number) => Promise<void>
  /** Where the box's relay listens inside it. */
  port: number
  /** A box's egress socket and its folder, made by the node's own rules (`egressSocket`). */
  socket: (box: string) => { socket: string; folder: string }
  write: (line: EventInput) => void
  actor: string
  now?: () => number
}

export class Environments {
  private readonly opts: EnvironmentsOptions
  private readonly building = new Map<string, Promise<NodeAnswer<'prepare'>>>()

  constructor(opts: EnvironmentsOptions) {
    this.opts = opts
  }

  /** Where an environment's folder is: `<home>/environments/<hash>`. */
  folderOf(hash: string): string {
    return join(this.opts.home, 'environments', hash)
  }

  /** Its checkout, with what its install wrote in it. */
  checkoutOf(hash: string): string {
    return join(this.folderOf(hash), 'checkout')
  }

  /** One environment held here, or null where it is not (or what is kept of it cannot be read, which counts as not). */
  async find(hash: string): Promise<EnvironmentHeld | null> {
    try {
      const kept = JSON.parse(
        await readFile(join(this.folderOf(hash), 'environment.json'), 'utf8'),
      ) as Kept
      if (kept.environment !== hash) return null
      const { task: _, ...held } = kept
      return held
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return null
      if (cause instanceof SyntaxError) return null
      throw cause
    }
  }

  /** Every environment held here. */
  async held(): Promise<EnvironmentHeld[]> {
    let names: string[]
    try {
      names = await readdir(join(this.opts.home, 'environments'))
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw cause
    }
    const all: EnvironmentHeld[] = []
    for (const name of names) {
      if (!/^[0-9a-f]{64}$/.test(name)) continue
      const one = await this.find(name)
      if (one) all.push(one)
    }
    return all.sort((a, b) => a.built.localeCompare(b.built))
  }

  /**
   * An environment gone: its snapshot forgotten by the provider and its
   * folder removed. Boxes made from it keep running — what they were made
   * from was copied. One that is not here is left so.
   */
  async forget(hash: string): Promise<void> {
    const held = await this.find(hash)
    if (held?.snapshot) await this.opts.provider.forget(held.snapshot)
    await rm(this.folderOf(hash), { recursive: true, force: true })
  }

  /** An environment built as `prepare` asks, or what one held already is; one build of each at a time. */
  prepare(ask: Prepare): Promise<NodeAnswer<'prepare'>> {
    const was = this.building.get(ask.environment)
    if (was) return was
    const now = this.build(ask).finally(() => this.building.delete(ask.environment))
    this.building.set(ask.environment, now)
    return now
  }

  private async build(ask: Prepare): Promise<NodeAnswer<'prepare'>> {
    const now = this.opts.now ?? Date.now
    const began = now()
    const held = await this.find(ask.environment)
    if (held) {
      return {
        environment: ask.environment,
        ok: true,
        failed: null,
        code: 0,
        timedOut: false,
        output: '',
        cut: 0,
        held,
        ms: 0,
      }
    }
    const { provider, proxy } = this.opts
    const deadline = began + ask.ms
    const id = buildBoxOf(ask.environment)
    const building = `${this.folderOf(ask.environment)}.build`
    const checkout = join(building, 'checkout')
    const { socket, folder } = this.opts.socket(id)
    let box: Sandbox | null = null
    const said = (
      answer: Omit<NodeAnswer<'prepare'>, 'environment' | 'ms' | 'held'> & {
        held?: EnvironmentHeld | null
      },
    ): NodeAnswer<'prepare'> => {
      const ms = now() - began
      const failed = answer.failed
      this.opts.write({
        type: 'environment_built',
        actor: this.opts.actor,
        task: ask.task,
        detail: {
          environment: ask.environment,
          ok: answer.ok,
          failed:
            failed === null
              ? null
              : typeof failed === 'string'
                ? failed
                : `install ${failed.install}`,
          code: answer.code,
          timedOut: answer.timedOut,
          provider: provider.name,
          kind: answer.held?.kind ?? null,
          ms,
        },
      })
      return { environment: ask.environment, ...answer, held: answer.held ?? null, ms }
    }
    // The install runs in the checkout, which the box is shown live: a
    // provider that cannot show one cannot build an environment, and says why.
    if (provider.capabilities.share !== 'live')
      return said({
        ok: false,
        failed: 'box',
        code: null,
        timedOut: false,
        output: `${provider.name} cannot show a box its checkout: ${provider.capabilities.why.share ?? 'it says it cannot'}`,
        cut: 0,
      })
    try {
      await rm(building, { recursive: true, force: true })
      await mkdir(building, { recursive: true, mode: 0o700 })
      await checkOut(checkout, ask.repo, await this.opts.mirrors.warm(ask.repo.from))
      // A box left by a build cut off before — a node that stopped mid-build — goes first.
      await (await provider.reopen(id))?.destroy()
      await mkdir(folder, { recursive: true, mode: 0o700 })
      await proxy.open({
        socket,
        task: ask.task,
        person: null,
        harness: 'environment',
        routes: [],
        allow: [...new Set(ask.allow ?? [])],
      })
      try {
        box = await provider.create({
          id,
          task: ask.task,
          env: proxyEnv(this.opts.port),
          egress: { socket },
          ...(ask.limits ? { limits: ask.limits } : {}),
          shared: [{ path: checkout, writable: true }],
        })
        await this.opts.relay(box, this.opts.port)
      } catch (cause) {
        return said({
          ok: false,
          failed: 'box',
          code: null,
          timedOut: false,
          output: (cause as Error).message.slice(-4_000),
          cut: 0,
        })
      }
      const lines: Array<{ line: string; failed: NodeAnswer<'prepare'>['failed'] }> = [
        ...ask.install.map((line, install) => ({ line, failed: { install } })),
        { line: ask.test, failed: 'test' as const },
      ]
      for (const one of lines) {
        const left = deadline - now()
        const ran =
          left < 1_000
            ? { code: null, timedOut: true, stdout: '', stderr: 'no time was left to run it' }
            : await execStoppable(box, ['sh', '-c', one.line], {
                cwd: checkout,
                timeoutMs: left,
                mark: `${id}-${lines.indexOf(one)}`,
              })
        if (ran.code !== 0 || ran.timedOut) {
          return said({
            ok: false,
            failed: one.failed,
            code: ran.code,
            timedOut: ran.timedOut,
            ...ranOutput(ran.stdout, ran.stderr),
          })
        }
      }
      // Its relay is the build's, not the environment's: a box made from it starts its own.
      await box.exec(['pkill', '-f', `${box.info.user.home}/.tade-relay.mjs`], { timeoutMs: 5_000 })
      const kind = provider.capabilities.snapshot
      const snapshot = kind === 'none' ? null : snapshotOf(ask.environment)
      let bytes: number | null = null
      if (snapshot) {
        // One a build cut off before left half-kept goes first: its name is this environment's.
        await provider.forget(snapshot)
        bytes = (await box.snapshot(snapshot)).bytes
      }
      const kept: Kept = {
        environment: ask.environment,
        snapshot,
        provider: provider.name,
        kind,
        built: new Date(now()).toISOString(),
        bytes,
        task: ask.task,
      }
      await writeFile(join(building, 'environment.json'), `${JSON.stringify(kept, null, 2)}\n`)
      await rm(this.folderOf(ask.environment), { recursive: true, force: true })
      await rename(building, this.folderOf(ask.environment))
      const { task: _, ...held } = kept
      return said({ ok: true, failed: null, code: 0, timedOut: false, output: '', cut: 0, held })
    } finally {
      const left: string[] = []
      if (box) await box.destroy().catch((err: Error) => left.push(`its box: ${err.message}`))
      await proxy.close(socket).catch((err: Error) => left.push(`its way out: ${err.message}`))
      await rm(folder, { recursive: true, force: true }).catch((err: Error) =>
        left.push(`its egress folder: ${err.message}`),
      )
      // Kept only where it was renamed into place; whatever is left here was not kept.
      await rm(building, { recursive: true, force: true }).catch((err: Error) =>
        left.push(`what was begun of it: ${err.message}`),
      )
      if (left.length > 0)
        this.opts.write({
          type: 'warning',
          actor: this.opts.actor,
          detail: {
            message: `the build of environment ${ask.environment.slice(0, 12)} could not take down ${left.join('; ')}`,
          },
        })
    }
  }
}
