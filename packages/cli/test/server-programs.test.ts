import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { neededPrograms } from '@tade/core/programs'
import { afterAll, describe, expect, it } from 'vitest'
import { tmp } from '../../../test/fixtures/mkrepo.ts'
import { serverDeclared } from '../src/commands/setup-facts.ts'

// Tade Server's own programs — firecracker and runsc for the node's boxes,
// Claude Code and Codex for its sign-ins, cloudflared for its tunnel — reach the Programs list `tade setup`, `tade
// update` and the Updates page read, where Tade Server is installed, and
// nowhere else. Firecracker is declared on every node and in use on none:
// a node runs its boxes with `DEFAULT_PROVIDER` (gVisor) unless told.

const root = tmp('tade-server-programs-')
afterAll(() => rmSync(root, { recursive: true, force: true }))

const env = (server: string, node: string) => ({
  TADE_SERVER_HOME: join(root, server),
  TADE_NODE_HOME: join(root, node),
})

describe('serverDeclared', () => {
  it('declares nothing on a machine with no server and no node', async () => {
    expect(await serverDeclared(env('no-server', 'no-node'))).toEqual([])
  })

  it('folds firecracker, runsc, the sign-ins and cloudflared in beside the ports, in use as the homes say', async () => {
    mkdirSync(join(root, 'server'))
    mkdirSync(join(root, 'node'))
    const installed = neededPrograms(await serverDeclared(env('server', 'node')))
    expect(installed.map((one) => [one.command, one.inUse])).toEqual([
      ['firecracker', false],
      ['runsc', false],
      ['claude', false],
      ['codex', false],
      ['cloudflared', false],
    ])

    mkdirSync(join(root, 'node', 'master'))
    writeFileSync(join(root, 'server', 'tunnel.json'), '{}')
    const running = neededPrograms(await serverDeclared(env('server', 'node')))
    expect(running.map((one) => [one.command, one.inUse])).toEqual([
      ['firecracker', false],
      ['runsc', true],
      ['claude', true],
      ['codex', true],
      ['cloudflared', true],
    ])
  })
})
