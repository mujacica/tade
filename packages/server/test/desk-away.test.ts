import { readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { AWAY_MODULES, AWAY_STYLES, DESK_SCRIPTS, deskScript, deskStyle } from '../src/desk.ts'

// The away view's own work view on the server's desk (`rail-view.js`): an
// agent on a laptop on the rail is drawn by the very modules this machine's
// Desk draws its own with, served by name. The list is held here to what
// `agent-work.js` really imports, so a module it starts importing is served
// the day it does, rather than found missing in a browser.

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), '../../web/src/assets')

/** Every module `agent-work.js` reaches, by its path under `assets/`. */
function closure(): string[] {
  const seen = new Set<string>()
  const go = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    const text = readFileSync(file, 'utf8')
    for (const one of text.matchAll(/^import[^'"]*['"](\.[^'"]+)['"]/gm))
      go(resolve(dirname(file), one[1] ?? ''))
    // And what it reads once it is needed (`import('./agent-head.js')`).
    for (const one of text.matchAll(/\bimport\(\s*'(\.[^']+)'\s*\)/g))
      go(resolve(dirname(file), one[1] ?? ''))
  }
  go(join(ASSETS, 'next/agent-work.js'))
  return [...seen].map((one) => relative(ASSETS, one)).sort()
}

describe('the away view’s work view on the desk', () => {
  it('serves every module it imports, and nothing past them', async () => {
    expect([...AWAY_MODULES].sort()).toEqual(closure())
    for (const one of AWAY_MODULES) {
      expect(DESK_SCRIPTS).toContain(`/desk/away/${one}`)
      expect(await deskScript(`/desk/away/${one}`)).toBe(readFileSync(join(ASSETS, one), 'utf8'))
    }
    // A path a browser chose never reaches a file.
    for (const path of [
      '/desk/away/../../package.json',
      '/desk/away/next/boot.js',
      '/desk/away/sw.js',
      '/desk/away/next/agent-work.js/',
    ])
      expect(await deskScript(path)).toBeNull()
  })

  it('serves its stylesheets by name, scoped to the work view', async () => {
    const page = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../src/desk/desk.html'),
      'utf8',
    )
    for (const one of AWAY_STYLES) {
      const style = (await deskStyle(`/desk/away/next/${one}`)) ?? ''
      // Its rules, only inside the work view: nothing of the page's own, and every name kept.
      expect(style).toMatch(/@scope \(\.place-work\) \{/)
      expect(style).not.toMatch(/@font-face|^:root|^body \{|^html \{/m)
      expect(page).toMatch(
        new RegExp(
          `<link (class="agent-head-sheet" )?rel="stylesheet" href="/desk/away/next/${one}">`,
        ),
      )
    }
    expect(await deskStyle('/desk/away/next/talk.css')).toContain('.tlist')
    expect(await deskStyle('/desk/away/next/agent.css')).toContain('.work-scroll')
    expect(await deskStyle('/desk/away/next/frame.css')).toBeNull()
    expect(await deskStyle('/desk/away/next/../desk.css')).toBeNull()
    // The icons it draws are in the desk's sprite, where `icons.js` looks.
    expect(page).toMatch(/<svg[^>]*class="[^"]*\bsprite\b/)
    for (const icon of ['chevron', 'file']) expect(page).toContain(`id="i-${icon}"`)
  })

  it('draws the desk in the away view’s own colours, light and dark as it is', () => {
    const page = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../src/desk/desk.html'),
      'utf8',
    )
    const tokens = (css: string) =>
      new Map(
        [
          ...css.matchAll(
            /(--[\w-]+):\s*(#[0-9a-f]{3,8}|light-dark\(#[0-9a-f]{3,8}, #[0-9a-f]{3,8}\))\s*;/gi,
          ),
        ].map((one) => [one[1], (one[2] ?? '').toLowerCase()]),
      )
    const desk = tokens(page)
    const away = tokens(readFileSync(join(ASSETS, 'next/desk.css'), 'utf8'))
    // The system picks, as it does on the away view: both shades of every token are in it.
    expect(page).toContain('color-scheme: light dark')
    const shared = [...desk.keys()].filter((name) => away.has(name))
    expect(shared).toEqual(expect.arrayContaining(['--bg', '--ink', '--side', '--card', '--line']))
    for (const name of shared) expect(desk.get(name), name).toBe(away.get(name))
  })
})
