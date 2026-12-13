import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { testSandboxProvider } from '@tade/sandboxes-core/conformance'
import { afterAll } from 'vitest'
import { FirecrackerProvider } from '../src/index.ts'

// Real Firecracker, rootless, as a KVM node runs it: its release, guest kernel
// and image where the install script puts them. Where this machine has no KVM
// or no Firecracker, every case that needs a box is skipped with that reason,
// from the provider's own probe.
const root = mkdtempSync(join(tmpdir(), 'tade-fc-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

testSandboxProvider('firecracker', () => new FirecrackerProvider({ root }), { kept: [root] })
