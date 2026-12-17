import { describe, expect, it } from 'vitest'
import { typedByPerson } from '../src/adapter.ts'

// Which prompts its `UserPromptSubmit` hook hears are the person's, typed in
// its lane, and which are Tade's own. The hook itself is driven in
// `adapter.test.ts`; this is the rule, case by case.

describe('a prompt submitted in its lane', () => {
  it('is Tade’s when it opened the agent, images and all, and only once', () => {
    const entry = { child: null, ours: ['fix the refund flow'] }
    expect(typedByPerson(entry, 'fix the refund flow\n\n[Image: /tmp/one.png]')).toBe(false)
    // Said once: the same words again are somebody typing them.
    expect(typedByPerson(entry, 'fix the refund flow')).toBe(true)
  })

  it('is Tade’s however its whitespace and kept words came back', () => {
    const entry = { child: null, ours: ['/zatvoreni never looks up numbers'] }
    expect(typedByPerson(entry, '`/zatvoreni`  never looks up\nnumbers')).toBe(false)
  })

  it('is nobody’s answer where it is a command, or a turn it began itself', () => {
    const entry = { child: null, ours: [] }
    expect(typedByPerson(entry, '/compact')).toBe(false)
    expect(typedByPerson(entry, '<task-notification>done</task-notification>')).toBe(false)
    expect(typedByPerson(entry, '   ')).toBe(false)
  })

  it('is never anybody typing where it runs headless', () => {
    const entry = { child: {} as never, ours: [] }
    expect(typedByPerson(entry, 'yes')).toBe(false)
  })

  it('is the person’s otherwise', () => {
    expect(typedByPerson({ child: null }, 'yes, B')).toBe(true)
  })
})
