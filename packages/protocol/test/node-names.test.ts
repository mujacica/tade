import { afterEach, beforeEach, expect, it } from 'vitest'
import { makeDeviceKey } from '../src/keys.ts'
import { askToLink, joinWithToken, pollOnce } from '../src/linking.ts'
import { ScriptedBackend } from '../src/scripted.ts'
import { LinkServer } from '../src/serve.ts'

// `tade node` calls every node `node` unless told otherwise, and the fleet,
// the ledger and a node's own journal know a node by its name: two linked
// under one would be counted as one. So the server gives each node a name no
// other linked node has — `node`, `node-2`, … — and says so where it is not
// the name the node asked for, which the node then keeps.

let server: LinkServer
let url: string

beforeEach(async () => {
  server = await LinkServer.open({ backend: new ScriptedBackend() })
  url = `http://127.0.0.1:${await server.listen(0)}`
})
afterEach(async () => {
  await server.close()
})

async function linkByCode(
  label: string,
  kind: 'node' | 'local' = 'node',
): Promise<{ device: string; user: string; label?: string }> {
  const given = await askToLink({ url, key: makeDeviceKey().publicKey, label, kind })
  await server.claim(given.user_code)!.finish(true)
  const polled = await pollOnce(url, given.device_code)
  if (!('linked' in polled)) throw new Error('not linked')
  return polled.linked
}

function labelOf(device: string): string | undefined {
  return server.devicesOf('u_1').find((one) => one.id === device)?.label
}

it('gives a second node linked by code the next free name, says it, and shows it before approval', async () => {
  const first = await linkByCode('node')
  // The name it asked for: nothing more is said, which an older node reads as it always did.
  expect(first).toEqual({ device: first.device, user: 'u_1' })
  expect(labelOf(first.device)).toBe('node')

  const given = await askToLink({
    url,
    key: makeDeviceKey().publicKey,
    label: 'node',
    kind: 'node',
  })
  // The person approving it is shown the name it will have.
  expect(server.pendingCode(given.user_code)?.label).toBe('node-2')
  await server.claim(given.user_code)!.finish(true)
  const polled = await pollOnce(url, given.device_code)
  if (!('linked' in polled)) throw new Error('not linked')
  expect(polled.linked.label).toBe('node-2')
  expect(labelOf(polled.linked.device)).toBe('node-2')

  const third = await linkByCode('node')
  expect(third.label).toBe('node-3')
})

it('gives a node joined with a token the next free name, and a revoked node’s name back', async () => {
  const first = await joinWithToken({
    url,
    token: server.mintJoinToken().token,
    key: makeDeviceKey().publicKey,
    label: 'node',
  })
  expect(first.label).toBeUndefined()
  const second = await joinWithToken({
    url,
    token: server.mintJoinToken().token,
    key: makeDeviceKey().publicKey,
    label: 'node',
  })
  expect(second.label).toBe('node-2')
  expect(labelOf(second.device)).toBe('node-2')

  // Revoked, its name is nobody's: the next node asking for it has it.
  await server.revoke(first.device)
  const third = await joinWithToken({
    url,
    token: server.mintJoinToken().token,
    key: makeDeviceKey().publicKey,
    label: 'node',
  })
  expect(third.label).toBeUndefined()
  expect(labelOf(third.device)).toBe('node')
})

it('never gives two nodes enrolled at once one name', async () => {
  const devices = await Promise.all(
    [1, 2, 3].map(() =>
      server.enrol('u_1', { key: makeDeviceKey().publicKey, label: 'node', kind: 'node' }),
    ),
  )
  expect(devices.map((one) => one.label).sort()).toEqual(['node', 'node-2', 'node-3'])
})

it('keeps a name of 63 characters within 63 when it adds to it', async () => {
  const long = 'n'.repeat(63)
  await server.enrol('u_1', { key: makeDeviceKey().publicKey, label: long, kind: 'node' })
  const next = await server.enrol('u_1', {
    key: makeDeviceKey().publicKey,
    label: long,
    kind: 'node',
  })
  expect(next.label).toBe(`${'n'.repeat(61)}-2`)
})

it('leaves a device that is not a node called what it asked, however many share it', async () => {
  const one = await linkByCode('laptop', 'local')
  const two = await linkByCode('laptop', 'local')
  expect([one.label, two.label]).toEqual([undefined, undefined])
  expect([labelOf(one.device), labelOf(two.device)]).toEqual(['laptop', 'laptop'])
  // Nor does a node's name count a device of another kind.
  const node = await server.enrol('u_1', {
    key: makeDeviceKey().publicKey,
    label: 'laptop',
    kind: 'node',
  })
  expect(node.label).toBe('laptop')
})
