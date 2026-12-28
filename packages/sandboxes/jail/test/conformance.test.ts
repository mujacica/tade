import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { testSandboxProvider } from '@tade/sandboxes-core/conformance'
import { afterAll } from 'vitest'
import { JailProvider } from '../src/index.ts'

// vessel's real jail, as a node runs it: Seatbelt on this Mac, namespaces on
// Linux. `TADE_JAIL` names the binary where it is not `jail` on PATH; where it
// cannot be run, every case that needs a box is skipped with the provider's
// own reason.
const jail = process.env.TADE_JAIL ?? 'jail'
const root = mkdtempSync(join(tmpdir(), 'tade-sandboxes-jail-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

testSandboxProvider('jail', () => new JailProvider({ root, jail }), { kept: [root] })
