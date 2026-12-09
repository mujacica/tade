import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { testWorkspaceDriver } from '@tade/drivers-core/conformance'
import type { Sandbox, SandboxProvider } from '@tade/sandboxes-core'
import { GvisorProvider } from '@tade/sandboxes-gvisor'
import { NoneProvider } from '@tade/sandboxes-none'
import { afterAll, describe } from 'vitest'
import { SandboxDriver } from '../src/index.ts'

// The suite, run on lanes inside a box. A box per workspace, made the first
// time the suite asks for one and found again by its id after that, because a
// second driver onto the same workspace is the node started again: a driver
// made afresh on the same box, which has to find the same lanes there.
//
// Twice: in a box that contains nothing (`none`), which runs everywhere, and
// in gVisor where runsc can make a box here — the one with a boundary, where
// tmux is reached only by the line the box hands over and a lane's output only
// through the folder it shares. That box is shown this checkout read-only, for
// the suite's echo child and its working folder; Node is in every box already.

const root = mkdtempSync(join(tmpdir(), 'tade-drivers-sandbox-'))

function suite(name: string, provider: SandboxProvider): void {
  const boxes = new Map<string, Promise<Sandbox>>()
  const boxFor = (workspace: string, folder: string): Promise<Sandbox> => {
    let box = boxes.get(workspace)
    if (!box) {
      box = provider.create({
        id: workspace,
        task: 'suite/lanes',
        env: {},
        egress: null,
        shared: [{ path: folder, writable: true }, { path: process.cwd() }],
      })
      boxes.set(workspace, box)
    }
    return box
  }

  testWorkspaceDriver(name, async (workspace) => {
    const folder = join(root, 'lanes', `${provider.name}-${workspace}`)
    mkdirSync(folder, { recursive: true })
    return new SandboxDriver({
      box: await boxFor(workspace, folder),
      folder,
      sharesProcesses: provider.capabilities.boundary === 'none',
    })
  })

  // Each test ends its own session; the box, with its tmux server and anything
  // left in it, goes with the file.
  afterAll(async () => {
    for (const box of boxes.values()) await (await box).destroy()
  })
}

suite('sandbox (none)', new NoneProvider({ root: join(root, 'none') }))

const gvisor = new GvisorProvider({ root: join(root, 'gvisor') })
const canBox = await gvisor.probe()
describe.skipIf(!canBox.ok)(`in gVisor${canBox.ok ? '' : ` (skipped: ${canBox.reason})`}`, () =>
  suite('sandbox (gvisor)', gvisor),
)

afterAll(() => rmSync(root, { recursive: true, force: true }))
