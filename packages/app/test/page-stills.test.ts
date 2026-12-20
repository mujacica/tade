import { describe, expect, it } from 'vitest'
import { type Still, stillsOf } from '../../web/scripts/still.ts'
import { pageReel } from '../scripts/page-svg.ts'
import {
  CONFIRM_PAGE,
  FIND_PAGE,
  LOGIN_PAGE,
  MACHINES_PAGE,
  PAGE_REEL,
  type PageStill,
} from '../scripts/pictures.ts'

// The away page's screens that only a press, another machine or a door off
// this one reaches (`PageStill`s): each drawn by the page itself over
// `PAGE_WORLD`, and held here to what it is a picture of — so a page that
// stops opening Find, choosing build-box, confirming a stop or drawing the
// login fails with the screen named, not as tade.sh's band showing something
// else.

/** The words a still shows, tags gone. */
const words = (still: Still | undefined) =>
  (still?.body ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

/** The dialogs a still has open as modals, each as its markup. */
const modals = (still: Still | undefined) =>
  [...(still?.body ?? '').matchAll(/<dialog[^>]*data-still-modal=""[^>]*>[\s\S]*?<\/dialog>/g)].map(
    (found) => found[0],
  )

const PAGES: readonly PageStill[] = [MACHINES_PAGE, FIND_PAGE, CONFIRM_PAGE, LOGIN_PAGE]

describe("the away page's named stills", async () => {
  const [machines, find, confirm, login, phoneThere] = await stillsOf(PAGE_REEL.world, [
    ...PAGES.map((one) => one.visit),
    { ...PAGE_REEL.phone, paths: ['/?m=build-box'] },
  ])

  it('says what each one shows, for anybody who cannot see it', () => {
    for (const one of PAGES) expect(one.about.length).toBeGreaterThan(40)
  })

  it('draws build-box chosen on the rail: its projects and agents, not this machine’s', () => {
    expect(machines?.bodyClass.split(' ')).toEqual(
      expect.arrayContaining(['has-rail', 'elsewhere']),
    )
    const said = words(machines)
    // A server that answers says what is going on there, not `up` (`rail-said.ts`).
    expect(said).toContain('Tade Server · 1 running · 1 waiting · 1 needs you')
    expect(said).toContain('Draft the 4.2 release notes')
    expect(said).toContain('Find why the login e2e test flakes')
    expect(said).toContain('Mac Studio')
    // The phone has it too, with the machine pill.
    expect(phoneThere?.bodyClass.split(' ')).toEqual(
      expect.arrayContaining(['has-rail', 'elsewhere']),
    )
    expect(words(phoneThere)).toContain('Draft the 4.2 release notes')
  })

  it('draws Find open over the agent, with its acts in it', () => {
    const [over] = modals(find)
    expect(over).toMatch(/^<dialog class="over find"/)
    expect(words(find)).toContain('Stop: Upgrade Stripe to v15')
  })

  it('draws the confirm an act you cannot undo opens, naming the machine it is on', () => {
    const [drawer] = modals(confirm)
    expect(drawer).toMatch(/^<dialog class="over confirm"/)
    expect(drawer).toContain('Stop on build-box')
    expect(drawer).toContain('Keep it as it is')
    // Drawn last, as the top layer would put it: nothing of the page is over it.
    expect(confirm?.body.endsWith('</dialog>')).toBe(true)
  })

  it('draws the passkey login and nothing else, at the address the phone reaches', () => {
    expect(login?.body).toMatch(/<main class="outside login"/)
    expect(login?.body).not.toContain('class="side"')
    const said = words(login)
    expect(said).toContain('tade.example.com')
    expect(said).toContain('This device is paired as Pixel.')
    expect(said).toContain('Use passkey')
  })

  it('lays a modal over the whole page in a picture, and adds nothing to one with none', () => {
    const room = { width: PAGE_REEL.desk.width, height: PAGE_REEL.desk.height, label: 'x' }
    const frame = (still: Still | undefined) => [
      { hold: 1, stills: still === undefined ? [] : [still], caption: '', about: '' },
    ]
    expect(pageReel(frame(confirm), room)).toContain('dialog[data-still-modal]{position:absolute')
    expect(pageReel(frame(machines), room)).not.toContain('data-still-modal')
  })
})
