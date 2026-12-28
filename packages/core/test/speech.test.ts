import { describe, expect, it } from 'vitest'
import { speakable } from '../src/speech.ts'

describe('speakable', () => {
  it('leaves plain words exactly as they are', () => {
    expect(speakable('Refunds has an agent on it now.')).toBe('Refunds has an agent on it now.')
    expect(speakable('Third')).toBe('Third')
  })

  it('never reads a code fence out loud', () => {
    const answer = [
      'The retry loop is the problem.',
      '',
      '```ts',
      'for (const attempt of attempts) await charge(attempt)',
      '```',
      '',
      'Two agents are on it.',
    ].join('\n')
    expect(speakable(answer)).toBe('The retry loop is the problem. Two agents are on it.')
  })

  it('drops triple quotes and what is inside them', () => {
    const answer = [
      'It printed:',
      '"""',
      'Traceback (most recent call last)',
      '"""',
      'so it threw.',
    ]
    expect(speakable(answer.join('\n'))).toBe('It printed: so it threw.')
  })

  it('drops a fence nobody closed, rather than reading the rest of the file', () => {
    expect(speakable('Here it is:\n```\nconst x = 1\nconst y = 2')).toBe('Here it is:')
  })

  it('says a path by its file, not segment by segment', () => {
    expect(speakable('The change is in packages/app/src/app.ts, near the top.')).toBe(
      'The change is in app.ts, near the top.',
    )
    expect(speakable('It lives under /Users/me/code/tade.')).toBe('It lives under tade.')
    expect(speakable('Look in src/state.ts.')).toBe('Look in state.ts.')
  })

  it('leaves alone what only looks like a path', () => {
    // One slash between two words is "and/or" far more often than a directory.
    expect(speakable('On 12/05/2024, one and/or the other.')).toBe(
      'On 12/05/2024, one and/or the other.',
    )
    expect(speakable('The task app/refunds is blocked.')).toBe('The task app/refunds is blocked.')
  })

  it('keeps inline code that is words and drops inline code that is not', () => {
    expect(speakable('Run `pnpm check` before you finish.')).toBe(
      'Run pnpm check before you finish.',
    )
    expect(speakable('It calls `this.opts.speaker.speak(text)` twice.')).toBe('It calls twice.')
  })

  it('takes the markup off a heading, a bullet and a link', () => {
    const answer = [
      '## What I found',
      '',
      '- **Two** failures in the *retry* path',
      '- See [the run](https://ci.example.com/42)',
    ].join('\n')
    expect(speakable(answer)).toBe('What I found. Two failures in the retry path. See the run')
  })

  it('reads a table as its cells, never its pipes and dashes', () => {
    const table = ['| task | state |', '| --- | --- |', '| refunds | blocked |'].join('\n')
    expect(speakable(table)).toBe('task, state. refunds, blocked')
  })

  it('is empty when there was nothing but markup', () => {
    expect(speakable('```\ncode\n```')).toBe('')
    expect(speakable('---')).toBe('')
  })

  it('closes each fence with its own marker, never with the other kind', () => {
    // A tilde fence inside a backtick one is content, not the closing half.
    const answer = ['It prints:', '```', 'a ~~~ b', '```', 'and then stops.'].join('\n')
    expect(speakable(answer)).toBe('It prints: and then stops.')
  })

  it('drops only the fence nobody closed, not the ones somebody did', () => {
    const answer = [
      'First:',
      '```',
      'one()',
      '```',
      'then:',
      '```',
      'two()', // nobody ever closes this one
    ].join('\n')
    expect(speakable(answer)).toBe('First: then:')
  })

  it('says a quote, a numbered step and a checkbox as their words', () => {
    expect(speakable('> It said no.')).toBe('It said no.')
    expect(speakable('1. Park it\n2. Start the other')).toBe('Park it. Start the other')
    expect(speakable('- [x] done\n- [ ] not yet')).toBe('done. not yet')
  })

  it('never reads a URL out, in any of the three ways they are written', () => {
    expect(speakable('See https://ci.example.com/42 for the run.')).toBe('See for the run.')
    expect(speakable('See <https://ci.example.com/42>.')).toBe('See.')
    expect(speakable('A picture: ![the graph](graph.png)')).toBe('A picture:')
  })

  it('says inline code that is a path as its file, however deep the path', () => {
    expect(speakable('It is in `src/state.ts` now.')).toBe('It is in state.ts now.')
    const deep = 'a/very/deeply/nested/directory/somewhere/else/entirely/state.ts'
    expect(speakable(`It is in \`${deep}\` now.`)).toBe('It is in state.ts now.')

    // It is the *file* that has to be worth hearing: past forty characters of
    // one, it is a thing to look at rather than a thing to say.
    const shouted = `${'a-very-long-generated-file-name'.repeat(2)}.ts`
    expect(speakable(`It is in \`src/${shouted}\` now.`)).toBe('It is in now.')
  })

  it('joins lines into one breath, so a heading does not run into the line under it', () => {
    expect(speakable('## What I found\nTwo failures')).toBe('What I found. Two failures')
    // A line that already ends in punctuation is not given a second full stop.
    expect(speakable('What I found:\nTwo failures.')).toBe('What I found: Two failures.')
  })
})
