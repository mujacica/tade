import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { testSandboxProvider } from '@tade/sandboxes-core/conformance'
import { afterAll } from 'vitest'
import { GvisorProvider } from '../src/index.ts'

// Real gVisor, rootless, as the node runs it. Where runsc cannot make a box
// here (not installed, or no AppArmor profile for it), every case that needs
// one is skipped with that reason, from the provider's own probe.
const root = mkdtempSync(join(tmpdir(), 'tade-gv-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

testSandboxProvider('gvisor', () => new GvisorProvider({ root }), { kept: [root] })
