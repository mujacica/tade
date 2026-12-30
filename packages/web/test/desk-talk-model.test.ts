import { describe, expect, it } from 'vitest'
import { modelShort } from '../src/assets/next/composer.js'
import { editOf, groupsOf, talkSettingAt } from '../src/assets/next/talk-model.js'

// The model chip in an orchestrator's box: Tade's own rows or a company's, the
// models of the account it runs on and its thinking levels, each a pick its
// Settings row would send.

const press = { verb: 'set', words: 'Model', was: 's1', about: '', typed: {}, asks: [] }
const pick = (value: string, options: string[]) => ({
  kind: 'pick',
  value,
  options: options.map((one) => ({ value: one, words: one === '' ? 'As it comes' : one })),
  hint: '',
  press,
  sure: '',
  reset: '',
})
const pageOf = (edit: unknown) => ({ parts: [{ rows: [{ edit }] }] })

describe('an orchestrator’s model chip', () => {
  it('reads and writes Tade’s own rows, or its company’s', () => {
    expect(talkSettingAt(null, 'model')).toBe('orchestrator.model')
    expect(talkSettingAt('acme', 'thinking')).toBe('groups.acme.orchestrator.thinking')
  })

  it('offers every model the row lists, then every level, then its settings', () => {
    const model = editOf(pageOf(pick('a/one', ['', 'a/one', 'a/two', 'a/three', 'a/four'])))
    const thinking = editOf(pageOf(pick('high', ['', 'low', 'high'])))
    const sent: [unknown, string][] = []
    const groups = groupsOf(model, thinking, null, (edit, value) => sent.push([edit, value]))
    expect(groups).toHaveLength(3)
    expect(groups[0]?.map((one) => one.label)).toEqual([
      'As it comes',
      'a/one',
      'a/two',
      'a/three',
      'a/four',
    ])
    expect(groups[0]?.find((one) => one.on)?.label).toBe('a/one')
    expect(groups[1]?.map((one) => one.label)).toContain('Thinking: low')
    groups[1]?.find((one) => one.label === 'Thinking: low')?.pick?.()
    expect(sent).toEqual([[thinking, 'low']])
    expect(groups[2]?.[0]?.href).toContain('orchestrator.model')
  })

  it('leads to Settings where the account has not said its models yet', () => {
    // A row with no list keeps its typed Change and no control.
    expect(editOf(pageOf(undefined))).toBeNull()
    const groups = groupsOf(null, null, 'acme', () => {})
    expect(groups).toHaveLength(1)
    expect(groups[0]?.[0]?.label).toBe('Choose its model in Settings')
    expect(groups[0]?.[0]?.href).toContain('groups.acme.orchestrator.model')
  })

  it('says a model short, as the window’s strip does', () => {
    expect(modelShort('anthropic/claude-opus-5-5')).toBe('Opus 5.5')
    expect(modelShort('claude-code/claude-sonnet-5-20260101')).toBe('Sonnet 5')
    expect(modelShort('openai/gpt-5-5-codex')).toBe('GPT 5.5 codex')
  })
})
