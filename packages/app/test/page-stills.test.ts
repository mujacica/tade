import { describe, expect, it } from 'vitest'
import { type Still, stillsOf } from '../../web/scripts/still.ts'
import { pageReel } from '../scripts/page-svg.ts'
import {
  awayPictureVisits,
  CONFIRM_PAGE,
  FIND_PAGE,
  LOGIN_PAGE,
  MACHINES_PAGE,
  PAGE_REEL,
  type PageStill,
  USAGE_PAGE,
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

const PAGES: readonly PageStill[] = [MACHINES_PAGE, FIND_PAGE, CONFIRM_PAGE, LOGIN_PAGE, USAGE_PAGE]

describe('the Away reel', async () => {
  const dark = awayPictureVisits('dark')
  const light = awayPictureVisits('light')
  const [list, approval, drawer, desk, size] = await stillsOf(PAGE_REEL.world, [
    ...dark.phones,
    light.desk,
    light.phones[0]!,
  ])

  it('shows row shortcuts, the docked reply box, and the open machines drawer on phones', () => {
    expect(list?.body).toContain('aria-label="Stop agent: Ledger endpoints"')
    expect(list?.body).toContain('aria-label="Close agent: Ledger tables for refunds"')
    expect(approval?.body).toMatch(/<textarea[^>]*placeholder="Or say what to do instead"/)
    const [open] = modals(drawer)
    expect(open).toMatch(/^<dialog class="over phone-drawer"/)
    expect(open).toContain('Mac Studio')
    expect(open).toContain('build-box')
    expect(open).toContain('drawer-nav')
  })

  it('shows the anchored dropdown on the desk and the size choices after Start now on a phone', () => {
    const menu = desk?.body.match(/<dialog class="agent-actions"[^>]*>[\s\S]*?<\/dialog>/)?.[0]
    expect(menu).toMatch(/open="" style="left: [\d.]+px; top: [\d.]+px;/)
    expect(menu).not.toContain('data-still-modal')
    expect(menu).toContain('Start now')
    const [picker] = modals(size)
    expect(picker).toContain('Start on which size?')
    expect(picker).toContain('Small · claude-haiku-4-5')
    expect(picker).toMatch(/aria-current="true"><span class="btn-words">Medium · claude-sonnet-5/)
    expect(picker).toContain('Large · claude-opus-5')
  })
})

describe("the away page's named stills", async () => {
  const [machines, find, confirm, login, usage, phoneThere] = await stillsOf(PAGE_REEL.world, [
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
    expect(said).toContain('1 running · 1 waiting · 1 needs you · Tade Server')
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

  it('draws the confirm removing an agent that would lose something opens, saying what', () => {
    const [drawer] = modals(confirm)
    expect(drawer).toMatch(/^<dialog class="over confirm"/)
    expect(drawer).toContain('Remove Partial refunds from the order page?')
    expect(drawer).toContain('Nothing has said it is finished.')
    expect(drawer).toContain('Remove anyway')
    expect(drawer).toContain('Keep')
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

  it('draws Usage and money read as the window reads it, never the screen being off', () => {
    const said = words(usage)
    expect(said).toContain('Usage and money')
    expect(said).toContain('Tokens')
    expect(said).toContain('checkout/stripe-v15')
    expect(usage?.body).toContain('class="ub"')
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

describe("the project's side in the README's pictures", async () => {
  const sides = await stillsOf(
    PAGE_REEL.world,
    (['dark', 'light'] as const).flatMap((theme) => {
      const { desk, phones } = awayPictureVisits(theme)
      return [desk, ...phones]
    }),
  )
  /** What each section of a side says closed: its name, its words and its number. */
  const closed = (still: Still | undefined) =>
    Object.fromEntries(
      [
        ...(still?.body ?? '').matchAll(
          /<span class="sb-w">([^<]*)<\/span><span class="sb-r">([^<]*)<\/span><span class="sb-n">([^<]*)</g,
        ),
      ].map(([, name, said, n]) => [name, [said, n]]),
    )

  it('says what is in each section, on the desk and the phone', () => {
    for (const still of [sides[0], sides[1]])
      expect(closed(still)).toMatchObject({
        'To-do': [
          'Oldest: Put every refund on a ledger, and email the customer when one lands.',
          '4',
        ],
        Documents: ['Newest: What Stripe v15 changes here', '2'],
        Changes: ['+25 −7', '3'],
        Files: ['4 folders', ''],
      })
  })

  it('never says a read failed: the world answers every one the side makes', () => {
    for (const still of sides) expect(words(still)).not.toContain('Could not be read')
  })
})

describe('the disconnected foot', async () => {
  const [still] = await stillsOf(PAGE_REEL.world, [{ ...PAGE_REEL.desk, offline: true }])

  it('keeps the warning and page links, and puts every snapshot figure away', () => {
    const foot = still?.body.match(/<footer class="footbar[\s\S]*?<\/footer>/)?.[0] ?? ''
    expect(foot).toMatch(/^<footer class="footbar is-offline">/)
    expect(foot).toContain('<span class="fb-live">Not connected since ')
    expect(foot).toContain('<span class="fb-tools">')
    for (const piece of ['fb-plan', 'fb-bg', 'fb-ext', 'fb-machine', 'fb-money'])
      expect(foot, piece).toContain(`${piece} fb-cut`)
    expect(foot).not.toContain('fb-live fb-cut')
    expect(foot).not.toContain('fb-tools fb-cut')
  })
})
