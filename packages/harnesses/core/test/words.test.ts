import { describe, expect, it } from 'vitest'
import { asWords, commandIn, openingWords, steeredWords } from '../src/words.ts'

const claude = { commands: ['compact', 'clear'] as const }

describe('words that begin with "/"', () => {
  it('keep their words and lose the command, by putting the first word in backticks', () => {
    expect(asWords('/zatvoreni (apps/web) never looks up numbers')).toBe(
      '`/zatvoreni` (apps/web) never looks up numbers',
    )
    expect(asWords('  /a\nsecond line')).toBe('  `/a`\nsecond line')
    expect(asWords('/')).toBe('`/`')
  })

  it('fence a first word that holds backticks with a longer run', () => {
    expect(asWords('/a`b c')).toBe('``/a`b`` c')
    expect(asWords('/ab` c')).toBe('``/ab` `` c')
  })

  it('leave everything else exactly as it was', () => {
    for (const text of ['fix /zatvoreni', 'Read your context file', '', 'a/b', '`/x`']) {
      expect(asWords(text)).toBe(text)
    }
  })

  it('name a command only when the harness declares it', () => {
    expect(commandIn('/compact', claude.commands)).toBe('compact')
    expect(commandIn('  /compact focus on the tests', claude.commands)).toBe('compact')
    expect(commandIn('/compacted the log', claude.commands)).toBeNull()
    expect(commandIn('/zatvoreni never looks up', claude.commands)).toBeNull()
    expect(commandIn('/compact', null)).toBeNull()
    expect(commandIn('/compact', [])).toBeNull()
  })

  it('open a task as words in every harness that reads commands, and verbatim in one that reads none', () => {
    expect(openingWords('/compact the history table', claude)).toBe('`/compact` the history table')
    expect(openingWords('/compact the history table', { commands: [] })).toBe(
      '`/compact` the history table',
    )
    expect(openingWords('/zatvoreni is broken', { commands: null })).toBe('/zatvoreni is broken')
  })

  it('steer a declared command as itself and anything else beginning with "/" as words', () => {
    expect(steeredWords('/compact', claude)).toBe('/compact')
    expect(steeredWords('/zatvoreni is broken', claude)).toBe('`/zatvoreni` is broken')
    expect(steeredWords('/compact', { commands: [] })).toBe('`/compact`')
    expect(steeredWords('/zatvoreni is broken', { commands: null })).toBe('/zatvoreni is broken')
  })

  it('keep a leading "!" words too, which Claude Code and pi run as a shell command when typed', () => {
    expect(asWords('!important: the cache is stale')).toBe('`!important:` the cache is stale')
    expect(asWords('!!rm -rf build')).toBe('`!!rm` -rf build')
    expect(asWords('  !ls\nsecond line')).toBe('  `!ls`\nsecond line')
    expect(asWords('fix it!')).toBe('fix it!')
    expect(openingWords('!ls is what it ran', claude)).toBe('`!ls` is what it ran')
    expect(steeredWords('!compact', claude)).toBe('`!compact`')
    expect(steeredWords('!ls', { commands: [] })).toBe('`!ls`')
    expect(steeredWords('!ls', { commands: null })).toBe('!ls')
  })

  it('are made words once: saying them again changes nothing', () => {
    const once = steeredWords('/zatvoreni is broken', claude)
    expect(steeredWords(once, claude)).toBe(once)
    expect(openingWords(once, claude)).toBe(once)
  })
})
