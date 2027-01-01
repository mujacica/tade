import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

// The video extension's samples are drawn and heard on a runner and nowhere else. What is held here
// is that only a person starts it, that it is given no key, and that it makes every sample there is.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const written = readFileSync(join(root, '.github/workflows/films.yml'), 'utf8')

describe('the films workflow', () => {
  it('runs only when somebody dispatches it, with no key and nothing it may write', () => {
    const workflow = parse(written) as { on?: unknown; permissions?: unknown }
    expect(workflow.on).toEqual({ workflow_dispatch: null })
    expect(workflow.permissions).toEqual({ contents: 'read' })
    expect(written).not.toMatch(/secrets\.|github\.token/)
  })

  it('makes every sample the extension has', () => {
    for (const name of readdirSync(join(root, 'packages/extensions/video/samples')))
      expect(written).toContain(`make.ts ${name.replace('.scenes', '')} `)
  })
})
