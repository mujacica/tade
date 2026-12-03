import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { ROUTES } from '../src/routes.ts'
import {
  AXE_CORE,
  allUnrun,
  axeRefused,
  CHECKS,
  cutFound,
  exitFor,
  INSTALL,
  LOOKS,
  MANUAL,
  PLAYWRIGHT_AT,
  READY,
  sayReport,
  WIDTHS,
  worstOf,
} from './browser-plan.ts'

// The browser harness, held to the one property that makes it worth having:
// **a machine with no browser reports `unrun`, never a pass.**
//
// This suite stays offline and drives no browser. What it asserts is the
// reporting — because the failure mode of an accessibility harness is not that
// it finds the wrong things, it is that it silently finds nothing and the run
// goes green. A report whose last line says `PASSED` on a machine that never
// opened a browser is worse than having no harness at all, and that is the
// exact shape this file makes impossible.
//
// It also holds the plan to the route table, so a screen added to the server
// and not to the harness cannot happen.

const run = promisify(execFile)
const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'browser.ts')

describe('the plan', () => {
  it('looks at every screen the machine serves', () => {
    const documents = ROUTES.filter(
      (route) => route.page !== undefined && route.name !== 'desk before',
    )
    expect(LOOKS).toHaveLength(documents.length)
    for (const route of documents) {
      expect(
        LOOKS.map((look) => look.name),
        route.name,
      ).toContain(route.name.replace(/\s+/g, '-'))
    }
  })

  it("looks at the page's two screens, at the paths the server serves them at", () => {
    // The overview and pairing: everything else is a panel of the window, in
    // the full view (§10 T5 of the Duo plan).
    expect(LOOKS.map((look) => look.path)).toEqual(['/', '/pair'])
    expect(LOOKS.every((look) => !look.path.includes(':'))).toBe(true)
  })

  it('includes the narrowest width the brief names, and marks it as the narrow one', () => {
    const narrow = WIDTHS.filter((one) => one.narrow === true)
    expect(narrow).toHaveLength(1)
    expect(narrow[0]?.width).toBe(360)
    // And two past the 34rem the overview turns into two columns at, at a
    // tablet's height and a laptop's, so both arrangements are looked at.
    expect(WIDTHS.map((one) => one.width)).toEqual([360, 834, 1440])
  })
})

describe('a report', () => {
  it('says unrun for every check when there is no browser, with the reason', () => {
    const why = 'playwright is not installed on this machine'
    const findings = allUnrun(why)
    expect(findings).toHaveLength(CHECKS.length)
    for (const one of findings) {
      expect(one.verdict).toBe('unrun')
      expect(one.said).toBe(why)
    }
  })

  it('never reads as a pass when anything was unrun', () => {
    // The sentence somebody quotes is the last one, so that is the one held.
    const said = sayReport(allUnrun('no browser'))
    expect(said).toContain('UNRUN')
    expect(said).not.toContain('PASSED')
    expect(worstOf(allUnrun('no browser'))).toBe('unrun')
  })

  it('is unrun even when one check passed and another could not be asked', () => {
    const mixed = [
      { check: 'landmarks', where: 'now @ phone', verdict: 'pass' as const, said: 'ok' },
      { check: 'axe', where: '—', verdict: 'unrun' as const, said: 'axe-core is not installed' },
    ]
    expect(worstOf(mixed)).toBe('unrun')
    expect(sayReport(mixed)).not.toContain('PASSED')
  })

  it('is a failure the moment anything failed, whatever else was unrun', () => {
    const mixed = [
      { check: 'axe', where: '—', verdict: 'unrun' as const, said: 'no axe' },
      { check: 'sideways', where: 'now @ phone', verdict: 'fail' as const, said: '40px over' },
    ]
    expect(worstOf(mixed)).toBe('fail')
    expect(sayReport(mixed)).toContain('FAILED')
  })

  it('is a pass only when every check ran and none failed', () => {
    const all = CHECKS.map((check) => ({
      check,
      where: 'now @ phone',
      verdict: 'pass' as const,
      said: 'ok',
    }))
    expect(worstOf(all)).toBe('pass')
    expect(sayReport(all)).toContain('PASSED')
  })

  it('is unrun for an empty report, because nothing asked is not nothing wrong', () => {
    expect(worstOf([])).toBe('unrun')
  })

  it('exits 0 for a pass, 1 for a failure and 2 for a run that could not be made', () => {
    // Three codes rather than two: a build that cannot tell "the page is
    // broken" from "nobody looked" is a build that treats them the same.
    expect(exitFor('pass')).toBe(0)
    expect(exitFor('fail')).toBe(1)
    expect(exitFor('unrun')).toBe(2)
  })

  it('names what it could not do, one row per check', () => {
    const said = sayReport(allUnrun('playwright is not installed on this machine'))
    for (const check of CHECKS) expect(said, check).toContain(check)
    expect(said).toContain('playwright is not installed')
  })
})

describe('what a browser cannot be asked', () => {
  it('names the steps a person still has to take, in every report', () => {
    // **A browser emulating a phone is not a phone.** Headless Chromium at
    // 360px registers a worker and loads offline, and none of that is evidence
    // about Safari's Add to Home Screen, about which icon iOS picks, or about
    // a shell on a phone that has been in a drawer for a fortnight.
    expect(MANUAL.length).toBeGreaterThan(3)
    const said = sayReport(allUnrun('no browser'))
    for (const step of MANUAL) expect(said).toContain(step)
  })

  it('prints them under a passing run too, so `PASSED` is not read as more', () => {
    const all = CHECKS.map((check) => ({
      check,
      where: 'a phone',
      verdict: 'pass' as const,
      said: 'ok',
    }))
    const said = sayReport(all)
    expect(said).toContain('PASSED')
    expect(said).toContain('asked of a person, not of this harness')
    expect(said).toContain('real iPhone')
  })

  it('counts none of them as a finding, in either direction', () => {
    // They are not verdicts and must never move one: a manual step nobody has
    // taken is not a failure, and one somebody has taken is not a pass this
    // program may claim.
    expect(worstOf(allUnrun('no browser'))).toBe('unrun')
    const counted = sayReport(allUnrun('no browser'))
    expect(counted).toContain(`${CHECKS.length} unrun`)
  })

  it('names reading a conversation back to its first line, and a long call whole', () => {
    for (const check of ['chat', 'back', 'call', 'brief'])
      expect(CHECKS as readonly string[], check).toContain(check)
  })

  it("names the overview's presses: drawn, tapped, and what was typed kept", () => {
    for (const check of ['controls', 'touch', 'typing'])
      expect(CHECKS as readonly string[], check).toContain(check)
  })

  it('names nothing cut to fit, and what Tade is doing said whole', () => {
    for (const check of ['cut', 'doing'])
      expect(CHECKS as readonly string[], check).toContain(check)
  })

  it('names the three an installed shell owns', () => {
    for (const check of ['install', 'offline-cold', 'no-api-cache']) {
      expect(CHECKS as readonly string[], check).toContain(check)
    }
  })
})

const script = (name: string) =>
  readFileSync(join(import.meta.dirname, '..', 'scripts', name), 'utf8')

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

  it('is asked by every harness that opens a page of the Desk', () => {
    for (const name of ['browser.ts', 'desk-harness.ts'])
      expect(script(name), name).toContain('CUT(CUT_ALLOWED)')
    for (const name of ['browser-desk.ts', 'browser-desk-talk.ts', 'browser-desk-agent.ts'])
      expect(script(name), name).toContain('await uncut(page, where)')
  })
})

describe('the harness itself', () => {
  it('ships no browser dependency into this repository', () => {
    // Playwright's install pulls hundreds of megabytes of browser onto every
    // contributor's machine and into every CI job. This repository holds the
    // line that `pnpm install` runs two scripts and installs nothing else, so
    // the harness is optional **on the machine** and says so when it is absent.
    const root = JSON.parse(
      readFileSync(join(import.meta.dirname, '..', '..', '..', 'package.json'), 'utf8'),
    )
    const named = { ...root.dependencies, ...root.devDependencies }
    for (const one of ['playwright', '@playwright/test', 'axe-core', 'puppeteer']) {
      expect(Object.keys(named), one).not.toContain(one)
    }
    const mine = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8'))
    for (const one of ['playwright', 'axe-core']) {
      expect(Object.keys({ ...mine.dependencies, ...mine.devDependencies }), one).not.toContain(one)
    }
  })

  it('says how to install what it needs, where somebody reading it will look', () => {
    const text = readFileSync(SCRIPT, 'utf8')
    expect(text).toContain('pnpm add -D')
    expect(text).toContain('playwright install chromium')
    // **With the exact versions**, the ones `axeRefused` holds it to: an
    // install line with none hands the verdict to whatever the registry has
    // that day.
    expect(text).toContain(INSTALL.split(' && ')[0])
    const skill = readFileSync(
      join(
        import.meta.dirname,
        '..',
        '..',
        '..',
        '.claude',
        'skills',
        'add-away-surface',
        'SKILL.md',
      ),
      'utf8',
    )
    expect(skill).toContain(INSTALL)
  })

  it('refuses, with the pinned install line, under any axe-core but the one it is held to', () => {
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

  it('runs, reports unrun, and exits 2 when no browser can be started', async () => {
    // The real script, in its own process, with a browser that cannot be
    // there. **Pointed at a path that does not exist on purpose**, so this is
    // the same verdict on a runner with nothing installed and on a laptop with
    // Playwright and three browsers — a test whose answer depended on the
    // machine would be green here and red for whoever has one.
    //
    // There are two ways to have no browser and the reason differs: the
    // package is not there at all, or it is and no binary is behind it. Both
    // are `unrun` and both say which, so what is asserted is that it is one of
    // them — not which machine this happens to be.
    //
    // The `unrun` path is the one that runs in CI for ever, so a throw in it
    // would be a harness nobody ever sees work, and this is the only thing
    // that notices.
    const answer = await run('node', [SCRIPT], {
      timeout: 60_000,
      env: { ...process.env, TADE_BROWSER: '/nowhere/at/all/not-a-browser' },
    }).catch((problem: { code?: number; stdout?: string }) => problem)
    const out = 'stdout' in answer ? (answer.stdout ?? '') : ''
    expect(out).toContain('the away view, in a real browser')
    expect(out).toContain('UNRUN')
    expect(out).toMatch(/playwright is not installed|a browser could not be started/)
    expect(out).not.toContain('PASSED')
    expect('code' in answer ? answer.code : 0).toBe(2)
  }, 70_000)
})

describe('what a navigation waits for', () => {
  // The bug this guards against produced the most misleading report this
  // harness can produce: every screen failing `landmarks` with the harness's
  // own `Timeout 30000ms exceeded`, no `axe`, target-size or sideways-scroll
  // check ever reached, and nothing anywhere saying that the waiting was the
  // thing at fault. It is also invisible offline — the suite drives no browser
  // — so a source check is the only thing that can hold it.

  const SCRIPTS = ['browser.ts', 'browser-pwa.ts'].map((name) =>
    readFileSync(join(import.meta.dirname, '..', 'scripts', name), 'utf8'),
  )

  it('never waits for the network to go idle, which a page holding a stream never does', () => {
    // `READY`'s own comment carries the argument and the two measurements.
    for (const text of SCRIPTS) expect(text).not.toContain('networkidle')
  })

  it('waits for the document rather than for nothing at all', () => {
    // Not `commit`, which resolves before the page has parsed: the checks read
    // the DOM immediately afterwards.
    expect(READY).toBe('load')
  })

  it('navigates only through that constant, so one place decides it', () => {
    for (const text of SCRIPTS) {
      for (const found of text.matchAll(/waitUntil: ([A-Za-z']+)/g)) {
        // `commit` is allowed where it is deliberate and commented: the offline
        // cold-load has no network to finish loading over.
        expect(['READY', "'commit'"], found[0]).toContain(found[1])
      }
    }
  })
})
