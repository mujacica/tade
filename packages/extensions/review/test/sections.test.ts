import { describe, expect, it } from 'vitest'
import { withSection } from '../src/sections.ts'

// One extension's section in a description somebody else wrote: everything
// outside its marks is theirs, to the byte.

const block = (words: string) => `<!-- shots:begin -->\n${words}\n<!-- shots:end -->`

describe('a section in a review’s description', () => {
  it('goes at the end, above the trailers, which stay last', () => {
    expect(withSection('What it does.\n', 'shots', 'one')).toBe(`What it does.\n\n${block('one')}`)
    expect(withSection('What it does.\n\nTade-Task: shop/a', 'shots', 'one')).toBe(
      `What it does.\n\n${block('one')}\n\nTade-Task: shop/a`,
    )
    expect(withSection('Hi.\r\n\r\nTade-Task: shop/a\r\n', 'shots', 'one')).toBe(
      `Hi.\r\n\r\n${block('one')}\n\nTade-Task: shop/a\r\n`,
    )
    expect(withSection('Tade-Task: shop/a', 'shots', 'one')).toBe(
      `${block('one')}\n\nTade-Task: shop/a`,
    )
    expect(withSection('', 'shots', 'one')).toBe(block('one'))
  })

  it('is replaced where it is, whatever was written around it since', () => {
    const edited = `Mine.  \r\n\r\n${block('one')}\n\n- a list they added\n\nTade-Task: shop/a`
    expect(withSection(edited, 'shots', 'two $& $1')).toBe(edited.replace('one', () => 'two $& $1'))
    expect(withSection(edited, 'shots', 'one')).toBe(edited)
  })

  it('is taken out with nothing to say, and never put in for it', () => {
    const body = 'Mine.\n\nTade-Task: shop/a'
    expect(withSection(withSection(body, 'shots', 'one'), 'shots', '')).toBe(body)
    expect(withSection(body, 'shots', '')).toBe(body)
  })

  it('leaves a description whose marks somebody broke, and another’s section', () => {
    const broken = 'Mine.\n\n<!-- shots:begin -->\none\n\ntheir words'
    expect(withSection(broken, 'shots', 'two')).toBe(broken)
    const both = withSection(withSection('Mine.', 'sizes', 'small'), 'shots', 'one')
    expect(withSection(both, 'shots', 'two')).toContain('small')
  })
})
