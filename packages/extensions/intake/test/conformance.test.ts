import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { extensionConformance } from '@tade/extensions-core/conformance'
import { intakeExtension } from '../src/extension.ts'

// The intake extension as a Tade Server loads it — GitHub's labelled issues
// and `/tade` commands, and Linear's labelled issues — held to the suite every
// extension passes. Each watch's own behaviour is its own file's.

extensionConformance(() => intakeExtension, { project: mkdtempSync(join(tmpdir(), 'tade-conf-')) })
