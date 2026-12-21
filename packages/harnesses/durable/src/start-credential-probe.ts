import { readFileSync } from 'node:fs'
import type { ModelRef } from './models.ts'
import { startCredential } from './start-credential.ts'

// One scheduled launch's probe, kept off the window thread. Input is only a
// model and a path; the credential is resolved and used here, never returned.
const { model, authPath } = JSON.parse(readFileSync(0, 'utf8')) as {
  model: ModelRef
  authPath?: string
}
const answer = await startCredential(model, authPath, {})
process.stdout.write(`${JSON.stringify(answer)}\n`, () => process.exit(0))
