import { describe, expect, it } from 'vitest'
import { fromSlack } from '../src/slack-markdown.ts'

// A thread reads as Slack draws it: what somebody writes in Slack's `mrkdwn` is
// said as the Markdown both renderers lay out, and what an agent wrote in
// Markdown — a table above all — is left as it was written.

describe('fromSlack', () => {
  it('says Slack’s bold and strike as Markdown’s, and leaves italic, which both write alike', () => {
    expect(fromSlack('*bold* and _italic_ and ~gone~')).toBe('**bold** and _italic_ and ~~gone~~')
    expect(fromSlack('*two words* end.')).toBe('**two words** end.')
    expect(fromSlack('(*in brackets*)')).toBe('(**in brackets**)')
  })

  it('leaves Markdown’s own bold, strike and tables as written', () => {
    expect(fromSlack('**bold** and ~~gone~~')).toBe('**bold** and ~~gone~~')
    const table = '| ID | Name |\n|---|---|\n| 776486 | Joseph |\n| 154255 | Emma |'
    expect(fromSlack(table)).toBe(table)
  })

  it('takes a star or a tilde in the middle of a word, or alone, as itself', () => {
    for (const said of ['2*3*4', 'a * b * c', 'snake_case_x', 'approx ~5 min', 'file*.ts'])
      expect(fromSlack(said)).toBe(said)
  })

  it('leaves code alone, inline and fenced, but for Slack’s escapes', () => {
    expect(fromSlack('run `*not bold*` now')).toBe('run `*not bold*` now')
    expect(fromSlack('`a &lt; b`')).toBe('`a < b`')
    expect(fromSlack('```\nif (a &lt; b) *x* = 1\n```')).toBe('```\nif (a < b) *x* = 1\n```')
    expect(fromSlack('```ts\nconst a = 1\n```')).toBe('```ts\nconst a = 1\n```')
  })

  it('puts Slack’s code on a line of its own, where Slack writes it on the backticks’ line', () => {
    expect(fromSlack('```const a = 1```')).toBe('```\nconst a = 1\n```')
    expect(fromSlack('```const a = 1\nb()```\nafter')).toBe('```\nconst a = 1\nb()\n```\nafter')
  })

  it('reads Slack’s escapes back', () => {
    expect(fromSlack('1 &lt; 2 &amp;&amp; 3 &gt; 2')).toBe('1 < 2 && 3 > 2')
    expect(fromSlack('&amp;lt;')).toBe('&lt;')
  })

  it('says Slack’s links, mentions and channels as Markdown and names', () => {
    expect(fromSlack('<https://x.example/a?b=1&amp;c=2|the page>')).toBe(
      '[the page](https://x.example/a?b=1&c=2)',
    )
    expect(fromSlack('<https://x.example>')).toBe('<https://x.example>')
    expect(fromSlack('<mailto:a@x.example|mail me>')).toBe('[mail me](mailto:a@x.example)')
    expect(fromSlack('hi <@U012ABCDEF|kenan> in <#C0123ABC|general>')).toBe('hi @kenan in #general')
    expect(fromSlack('<@U012ABCDEF>')).toBe('@U012ABCDEF')
    expect(fromSlack('<!here> and <!channel>')).toBe('@here and @channel')
  })

  it('never makes a link of an address Slack would not follow', () => {
    expect(fromSlack('<javascript:alert(1)|click>')).toBe('<javascript:alert(1)|click>')
    expect(fromSlack('<https://x.example|[a](javascript:b)>')).toBe(
      '[\\[a\\](javascript:b)](https://x.example)',
    )
  })

  it('keeps a star or tilde inside an address the address’s', () => {
    expect(fromSlack('https://x.example/a~b*c* ok')).toBe('https://x.example/a~b*c* ok')
    expect(fromSlack('[a](https://x.example/*b*)')).toBe('[a](https://x.example/*b*)')
  })

  it('quotes a `>` line alone, and everything after `>>>`', () => {
    expect(fromSlack('> quoted\nnot quoted')).toBe('> quoted\n\nnot quoted')
    expect(fromSlack('&gt; quoted')).toBe('> quoted')
    expect(fromSlack('before\n>>> all\nof this')).toBe('before\n\n> all\n> of this')
  })

  it('says Slack’s bullets as a list’s', () => {
    expect(fromSlack('• one\n• two\n  ◦ under')).toBe('- one\n- two\n  - under')
    // A line after the list is its own, as Slack draws it, not the last item's.
    expect(fromSlack('• one\nafter')).toBe('- one\n\nafter')
  })
})
