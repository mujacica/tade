import { describe, expect, it } from 'vitest'
import { checkKind } from '../src/read.ts'

// Where a check comes from, as a phone draws its row: read off what the
// reading wrote on it, never its name alone — a CI step may share the hook's.

describe('where a check comes from', () => {
  it('is the hook, the related tests, the config’s command, or CI', () => {
    expect(checkKind({ id: 'pre-commit', from: '.githooks/pre-commit' })).toBe('hook')
    expect(checkKind({ id: 'pre-commit', from: 'lefthook.yml' })).toBe('hook')
    expect(checkKind({ id: 'related', related: true, from: 'package.json › test:related' })).toBe(
      'related',
    )
    expect(checkKind({ id: 'tests', from: 'test_command' })).toBe('command')
    expect(checkKind({ id: 'types', from: '.github/workflows/ci.yml › check' })).toBe('ci')
    // A CI step named after the hook is CI's.
    expect(checkKind({ id: 'pre-commit', from: '.github/workflows/ci.yml › lint' })).toBe('ci')
  })
})
