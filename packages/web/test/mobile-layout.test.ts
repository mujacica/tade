import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { sheetFor } from '../scripts/still-css.ts'

const HAS = new Set([
  '.agent-bar',
  '.is-compact',
  '.agent-machine',
  '.wtop',
  '.mh',
  '.mtabs',
  '.mruns',
  '.acts',
  '.mtools',
  '.back',
  '.head-state',
  '.sub',
  '.persona-mark',
  '.head-primary',
  '.is-stop',
  '.btn-words',
  '.about-toggle',
  '.is-open',
  '.tree-tab',
  '.run-pick',
  '.ctx',
  '.ctx-meter',
  '.macct',
  '.about',
  '.about-body',
  '.head-came',
  '.is-line',
  '.on-agent',
  '.top',
  '.keyboard-up',
  '.on-screen',
  '.tade',
  '.talk-scroll',
  '.work-scroll',
  '.latest',
  '.talk-dock',
  '.talk-row',
  '.talk-field',
  '.talk-clip',
  '.send',
  '.sheet-grip',
  '.is-swiping',
  '.sheet-close',
  '.over',
  '.find',
  '.signin',
  '.amenu-top',
  '.composer',
  '.dock',
  '.scroll',
  '.decide',
  '.pane',
  '.work',
  '.tab',
  '.tabs',
  '.ic',
])

const layout = (width: number, pointer: 'coarse' | 'fine' = 'coarse') =>
  sheetFor({ width, height: 844, pointer, scope: 'f' }, HAS)

const read = (name: string) =>
  readFileSync(new URL(`../src/assets/next/${name}`, import.meta.url), 'utf8')

describe('phone space at iPhone and Android widths', () => {
  it.each([390, 412])('keeps the agent controls in one sideways strip at %ipx', (width) => {
    const sheet = layout(width)
    expect(sheet).toContain('.f .agent-bar.is-compact')
    expect(sheet).toContain('.f .agent-bar.is-compact .agent-machine')
    expect(sheet).toContain('overflow-x: auto')
    expect(sheet).toContain('.f .agent-bar.is-compact .head-primary.is-stop .ic')
    // One row: its tabs are in its menu, and of its vitals only the context bar stays.
    expect(sheet).toContain('.f .agent-bar.is-compact .mtabs,')
    expect(sheet).toContain('.f .agent-bar.is-compact .mruns > :not(.ctx)')
    expect(sheet).toContain('.f [data-sheet-gesture]::before')
    expect(sheet).toContain('.tade > .latest')
    expect(sheet).toContain('max-height: min(')
    expect(sheet).toContain('-webkit-overflow-scrolling: touch')
    expect(sheet).not.toContain('agent-top-hidden')
  })

  it('leaves the desktop head as the original display: contents wrapper', () => {
    const sheet = layout(1280, 'fine')
    expect(sheet).toContain('.f .agent-bar')
    expect(sheet).toContain('display: contents')
    expect(sheet).not.toContain('.f .agent-bar.is-compact {')
    expect(sheet).not.toContain('.f [data-sheet-gesture]::before {')
  })

  it('keeps Newest’s row stable when it hides', () => {
    const sheet = read('talk.css')
    expect(sheet).toMatch(/\.tade > \.latest\[hidden\][\s\S]*?display: flex !important/)
    expect(sheet).toMatch(/\.tade > \.latest\[hidden\][\s\S]*?visibility: hidden/)
  })

  it('uses the shared light and dark tokens, not a phone-only palette', () => {
    const tokens = read('desk.css')
    expect(tokens).toContain('--bg: light-dark(')
    expect(tokens).toContain(':root[data-theme="light"]')
    expect(tokens).toContain(':root[data-theme="dark"]')
    const compact = read('agent-head.css').split('/* The agent-only phone strip')[1] ?? ''
    expect(compact).not.toMatch(/#[0-9a-f]{3,8}\b/i)
  })
})
