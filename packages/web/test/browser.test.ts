import { execFile } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { SIZES } from '../src/assets/next/sizes.js'
import {
  AXE_CORE,
  axeRefused,
  cutFound,
  exitFor,
  type Finding,
  INSTALL,
  insetsAsVars,
  insideSafeArea,
  MANUAL,
  PLAYWRIGHT_AT,
  sayReport,
  worstOf,
} from './browser-plan.ts'

// The browser harness, held to the one property that makes it worth having:
// **a machine with no browser reports `unrun`, never a pass.**
//
// This suite stays offline and drives no browser. What it asserts is the
// reporting — because the failure mode of an accessibility harness is not that
// it finds the wrong things, it is that it silently finds nothing and the run
// goes green.

const run = promisify(execFile)
const SCRIPTS = join(import.meta.dirname, '..', 'scripts')
const script = (name: string) => readFileSync(join(SCRIPTS, name), 'utf8')
/** Every script that opens a page of the Desk. */
const RIGS = readdirSync(SCRIPTS).filter((name) => /^browser-desk(-\w+)?\.ts$/.test(name))

const one = (verdict: Finding['verdict']): Finding => ({
  check: 'axe',
  where: 'For you @ phone',
  verdict,
  said: 'what it said',
})

describe('a report', () => {
  it('is unrun when anything could not be asked, and says it is not a pass', () => {
    const said = sayReport([one('pass'), one('unrun')])
    expect(worstOf([one('pass'), one('unrun')])).toBe('unrun')
    expect(said).toContain('UNRUN')
    expect(said).not.toContain('PASSED')
  })

  it('is a failure the moment anything failed, whatever else was unrun', () => {
    expect(worstOf([one('unrun'), one('fail'), one('pass')])).toBe('fail')
    expect(sayReport([one('fail')])).toContain('FAILED')
  })

  it('is a pass only when every check ran and none failed', () => {
    expect(worstOf([one('pass'), one('pass')])).toBe('pass')
    expect(sayReport([one('pass')])).toContain('PASSED')
  })

  it('is unrun for an empty report, because nothing asked is not nothing wrong', () => {
    expect(worstOf([])).toBe('unrun')
  })

  it('exits 0 for a pass, 1 for a failure and 2 for a run that could not be made', () => {
    expect([exitFor('pass'), exitFor('fail'), exitFor('unrun')]).toEqual([0, 1, 2])
  })

  it('names the steps a person still has to take, and counts none of them', () => {
    const said = sayReport([one('pass')])
    expect(said).toContain('real iPhone')
    expect(said).toContain('1 pass · 0 fail · 0 unrun')
    for (const step of MANUAL) expect(said).toContain(step)
  })
})

describe('the cut check', () => {
  it('fails on anything drawn cut and on a rule that asks for it, and says which', () => {
    const none = { cut: [], rules: [], folds: 2 }
    expect(cutFound(none)).toEqual({
      verdict: 'pass',
      said: 'nothing cut; 2 folded with the mark that opens them',
    })
    expect(cutFound({ ...none, cut: ['clipped b "Export"'] })).toEqual({
      verdict: 'fail',
      said: 'clipped b "Export"',
    })
    expect(cutFound({ ...none, rules: ['.row .s'] }).said).toBe('a rule asks for it: .row .s')
    expect(cutFound({ ...none, rules: ['.row .s'] }).verdict).toBe('fail')
  })

  it('is asked by every script that opens a page of the Desk, and axe with it', () => {
    expect(RIGS.length).toBeGreaterThan(6)
    for (const name of RIGS) expect(script(name), name).toContain('await uncut(page, ')
    expect(script('desk-harness.ts')).toContain('CUT(CUT_ALLOWED)')
    expect(script('desk-harness.ts')).toContain('await axeOn(page, where)')
  })
})

describe('the Desk walk', () => {
  it('visits the three Threads screens through the phone shape and desk edge checks', () => {
    const desk = script('browser-desk.ts')
    for (const name of ['threads-rail', 'threads-channel', 'threads-thread'])
      expect(desk, name).toContain(`name: '${name}'`)
    for (const path of [
      '/?v=threads&list=1',
      '/?v=threads&w=channel:releases',
      '/?v=threads&w=channel:releases&at=task:parcel-api/webhook-retries',
    ])
      expect(desk, path).toContain(`path: '${path}'`)
    for (const waits of ['.th-group a', '.th-page .th-rows li a', '.th-lines li'])
      expect(desk, waits).toContain(`waits: '${waits}'`)
    expect(desk.match(/phone: true/g)).toHaveLength(4)
    expect(desk).toContain(
      "if ('phone' in look && !phoneGeometry && size.name !== 'desk') continue",
    )
    expect(desk).toContain(
      "if (dark && (!('phone' in look) || phoneGeometry)) await measured(page, size, where)",
    )
  })

  it('opens the phone drawer and reads this machine’s free disk there, where a phone has no foot', () => {
    const desk = script('browser-desk.ts')
    expect(desk).toContain("name: 'drawer'")
    expect(desk).toContain("if ('phoneOnly' in look && size.name !== 'phone') continue")
    expect(desk).toContain("'drawer says disk'")
  })
})

describe('the looks at a gate’s check', () => {
  it('are in the walk the gate itself runs, and the list is looked at with its column at its narrowest', () => {
    const desk = script('browser-desk.ts')
    for (const name of ['gate-going', 'gate-clear', 'gate-red', 'gate-list-narrow'])
      expect(desk, name).toContain(`name: '${name}'`)
    expect(desk).toContain(`side: ${SIZES.side.min} }`)
  })

  it('checks the head figures, first-line marks and touch targets in those pictures', () => {
    const desk = script('browser-desk.ts')
    expect(desk).toContain('await gateGeometry(page, size, where)')
    for (const name of ['gate figures', 'gate marks', 'gate targets'])
      expect(desk).toContain(`'${name}'`)
  })
})

describe('the desk talk read-back', () => {
  it('does not throw when no row is drawn at the viewport edge', () => {
    const expression = script('browser-desk-talk.ts').match(/const place = `([^`]+)`/)?.[1]
    expect(expression).toBeDefined()
    const read = new Function('document', `return ${expression}`) as (document: unknown) => unknown
    const document = {
      querySelector: () => ({ getBoundingClientRect: () => ({ top: 0 }) }),
      querySelectorAll: () => [],
    }
    expect(read(document)).toBe('none')
  })
})

describe('the edge check', () => {
  it('lets an icon identify a filled press at 3:1, as words do at 4.5:1', () => {
    const snippets = script('browser-snippets.ts')
    expect(snippets).toContain("const mark = node.querySelector('svg.ic')")
    expect(snippets).toContain(
      "const needed = node.textContent.trim() !== '' ? 4.5 : mark === null ? 0 : 3",
    )
    expect(snippets).toContain('ratio(ink.slice(0, 3), fill.slice(0, 3)) >= needed')
  })
})

describe('the insets, as the harness answers a stylesheet', () => {
  it('turns every inset into the property the harness sets, and nothing else', () => {
    const css = [
      'a { padding: env(safe-area-inset-top) env( safe-area-inset-right ); }',
      'b { bottom: calc(1px + env(safe-area-inset-bottom, 0px)); }',
      'c { left: env(safe-area-inset-left, calc(1px + 2px)); color: red; }',
    ].join('\n')
    expect(insetsAsVars(css)).toBe(
      [
        'a { padding: var(--duo-inset-top, 0px) var(--duo-inset-right, 0px); }',
        'b { bottom: calc(1px + var(--duo-inset-bottom, 0px)); }',
        'c { left: var(--duo-inset-left, 0px); color: red; }',
      ].join('\n'),
    )
  })
})

describe('the panel’s safe area', () => {
  const narrow = { width: 466, height: 678, insets: [84, 0, 34, 0] as const }
  const wide = { width: 669, height: 951, insets: [84, 0, 34, 0] as const }

  it.each([
    {
      name: 'narrow',
      size: narrow,
      panel: { left: 8, top: 76, right: 394, bottom: 586 },
      pill: 274,
    },
    {
      name: 'wide',
      size: wide,
      panel: { left: 8, top: 76, right: 448, bottom: 859 },
      pill: 531,
    },
  ])('allows a $name Duo panel beside the pill, never beneath it', ({ size, panel, pill }) => {
    expect(insideSafeArea(panel, size, true)).toBe(true)
    expect(insideSafeArea({ ...panel, top: 20, right: pill }, size, true)).toBe(true)
    expect(insideSafeArea({ ...panel, top: 20, right: pill + 1 }, size, true)).toBe(false)
    expect(insideSafeArea({ ...panel, top: 75, right: pill + 1 }, size, true)).toBe(false)
    expect(insideSafeArea({ ...panel, top: -1, right: pill }, size, true)).toBe(false)
  })

  it('keeps a phone’s full inset and every other edge strict', () => {
    const phone = { width: 390, height: 844, insets: [59, 0, 34, 0] as const }
    const panel = { left: 0, top: 59, right: 390, bottom: 810 }
    expect(insideSafeArea(panel, phone, false)).toBe(true)
    expect(insideSafeArea({ ...panel, top: 58 }, phone, false)).toBe(false)
    expect(insideSafeArea({ ...panel, left: -1 }, phone, false)).toBe(false)
    expect(insideSafeArea({ ...panel, right: 391 }, phone, false)).toBe(false)
    expect(insideSafeArea({ ...panel, bottom: 811 }, phone, false)).toBe(false)
  })
})

describe('the harness itself', () => {
  it('pins the browser harness packages as web dev dependencies only', () => {
    const root = JSON.parse(
      readFileSync(join(import.meta.dirname, '..', '..', '..', 'package.json'), 'utf8'),
    )
    const mine = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8'))
    expect(mine.devDependencies.playwright).toBe(PLAYWRIGHT_AT)
    expect(mine.devDependencies['axe-core']).toBe(AXE_CORE)
    for (const name of ['playwright', 'axe-core']) {
      expect(mine.dependencies[name], name).toBeUndefined()
      expect(root.dependencies?.[name], name).toBeUndefined()
      expect(root.devDependencies[name], name).toBeUndefined()
    }
    const named = Object.keys({
      ...root.dependencies,
      ...root.devDependencies,
      ...mine.dependencies,
      ...mine.devDependencies,
    })
    for (const not of ['@playwright/test', 'puppeteer']) expect(named, not).not.toContain(not)
  })

  it('resolves both harness packages from @tade/web without an override', () => {
    for (const name of ['playwright', 'axe-core'])
      expect(() => import.meta.resolve(name), name).not.toThrow()
  })

  it('says how to install the pinned harness and browser in the recipe', () => {
    const skill = join(import.meta.dirname, '../../../.claude/skills/add-away-surface/SKILL.md')
    expect(readFileSync(skill, 'utf8')).toContain(INSTALL)
  })

  it('refuses, with the pinned install line, any axe-core but the one it is held to', () => {
    // axe-core 4.14.0 made `label-content-name-mismatch` serious and turned one
    // run into 93 failures with the page unchanged, so an unpinned axe-core is
    // a verdict nobody chose.
    expect(AXE_CORE).toMatch(/^\d+\.\d+\.\d+$/)
    expect(PLAYWRIGHT_AT).toMatch(/^\d+\.\d+\.\d+$/)
    expect(axeRefused(AXE_CORE)).toBeNull()
    for (const other of ['4.10.3', '4.15.0', `${AXE_CORE}-canary.1`]) {
      const said = axeRefused(other) ?? ''
      expect(said, other).toContain(`axe-core ${other} is installed`)
      expect(said, other).toContain(INSTALL)
    }
  })

  it('never waits for the network to go idle, which a page holding a stream never does', () => {
    for (const name of [...RIGS, 'desk-harness.ts'])
      expect(script(name), name).not.toContain('networkidle')
  })

  it('runs, reports unrun, and exits 2 when no browser can be started', async () => {
    // The real script, in its own process, with a browser that cannot be there:
    // the same verdict on a runner with nothing installed and on a laptop with
    // Playwright and three browsers.
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      TADE_BROWSER: '/nowhere/at/all/not-a-browser',
    }
    delete env.TADE_PLAYWRIGHT
    delete env.TADE_AXE
    const answer = await run('node', [join(SCRIPTS, 'browser-desk-door.ts')], {
      timeout: 60_000,
      env,
    }).catch((problem: { code?: number; stdout?: string }) => problem)
    const out = 'stdout' in answer ? (answer.stdout ?? '') : ''
    expect(out).toContain('UNRUN')
    expect(out).not.toContain('PASSED')
    expect(out).toContain('/nowhere/at/all/not-a-browser')
    expect(out).toContain('pnpm exec playwright install chromium')
    expect('code' in answer ? answer.code : 0).toBe(2)
  }, 70_000)
})
