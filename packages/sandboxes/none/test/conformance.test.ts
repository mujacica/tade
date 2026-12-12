import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { testSandboxProvider } from '@tade/sandboxes-core/conformance'
import { afterAll } from 'vitest'
import { NoneProvider } from '../src/index.ts'

const root = mkdtempSync(join(tmpdir(), 'tade-sandboxes-none-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

testSandboxProvider('none', () => new NoneProvider({ root }), { kept: [root] })
