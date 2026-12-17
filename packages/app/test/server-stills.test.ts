import { describe, expect, it } from 'vitest'
import { type Still, stillsOf } from '../../web/scripts/still.ts'
import { StillDocument } from '../../web/scripts/still-dom.ts'
import { pageReel } from '../scripts/page-svg.ts'
import {
  PAGE_REEL,
  type PageStill,
  SERVER_INBOX_PAGE,
  SERVER_INTAKE_PAGE,
  SERVER_LAPTOP_PAGE,
  SERVER_REEL,
} from '../scripts/pictures.ts'

// Tade Server's desk, drawn by its own `desk.js` over build-box
// (`packages/cli/test/screens/server-desk.ts`) — the README's `server-desk.svg`
// and the stills tade.sh asks for by name — held here to what each is a
// picture of, so a desk that stops drawing its Inbox, its rail or its Intake
// fails with the screen named rather than as a picture of something else.

/** The words a still shows, tags gone. */
const words = (still: Still | undefined) =>
  (still?.body ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

const PAGES: readonly PageStill[] = [SERVER_INBOX_PAGE, SERVER_LAPTOP_PAGE, SERVER_INTAKE_PAGE]

describe('the server desk’s stills', async () => {
  const [inbox, laptop, intake, agents, tade, phone] = await stillsOf(SERVER_REEL.world, [
    ...PAGES.map((one) => one.visit),
    { ...SERVER_REEL.desk, paths: ['/?v=agents', '/?v=tade'] },
    // tade.sh draws a named still's phone on the away view's phone: one of the server's browsers too.
    { ...PAGE_REEL.phone, paths: ['/'] },
  ])

  it('says what each one shows, for anybody who cannot see it', () => {
    for (const one of PAGES) expect(one.about.length).toBeGreaterThan(40)
  })

  it('is the desk, signed in and linked, in the colours asked for', () => {
    for (const one of [inbox, laptop, intake, agents, tade, phone]) {
      expect(one?.page).toBe('server-desk')
      expect(one?.theme).toBe('dark')
      expect(words(one)).toContain('linked')
    }
  })

  it('draws the Inbox: what waits on you there, and the rail with the laptop linked to it', () => {
    const said = words(inbox)
    expect(said).toContain('Draft the 4.2 release notes')
    expect(said).toContain('asks which of two changelogs to start from')
    expect(said).toContain('Requests from outside')
    expect(said).toContain('@octocat · mobile · waiting for you')
    expect(said).toContain('build-box up, 2 waiting')
    expect(said).toContain('Mac Studio up, 2 waiting')
    expect(words(phone)).toContain('Draft the 4.2 release notes')
  })

  it('draws the laptop chosen on the rail: its own agents, with what may be pressed there', () => {
    expect(laptop?.bodyClass.split(' ')).toContain('elsewhere')
    const said = words(laptop)
    expect(said).toContain('Upgrade Stripe to v15')
    expect(said).toContain('Bash: npm i stripe@15')
    expect(said).toMatch(/Allow Deny Set aside Stop/)
    // build-box's own work is not on the laptop's screen.
    expect(said).not.toContain('Draft the 4.2 release notes')
  })

  it('draws Intake: the request, its presses and every check made as it starts', () => {
    const said = words(intake)
    expect(said).toContain('Approve and start')
    expect(said).toContain('Approve into the queue')
    expect(said).toContain('surfaces.intake.sources.github.accept')
  })

  it('draws a list with nothing it left out as the word null', () => {
    // `replaceChildren(null)` is the text "null" in a browser, and was on Agents.
    expect(words(agents)).toContain('Find why the login e2e test flakes')
    expect(words(agents)).toContain('Finished · 1')
    for (const one of [inbox, laptop, intake, agents, tade, phone])
      expect(words(one)).not.toMatch(/\bnull\b|\bundefined\b/)
  })

  it('signs a reply of Tade’s as Tade, never as its server id', () => {
    expect(words(tade)).toContain('Tade · 13:21 The flaky login test in mobile')
    expect(words(tade)).not.toContain('orchestrator:u_1')
  })

  it('draws a desk still with the desk’s own stylesheet and sprite', () => {
    const svg = pageReel([{ hold: 1, stills: inbox ? [inbox] : [], caption: '', about: '' }], {
      width: SERVER_REEL.width,
      height: SERVER_REEL.height,
      label: 'x',
    })
    expect(svg).toContain('.still-desk-1280x800')
    expect(svg).toContain('<symbol id="i-intake"')
    expect(svg).not.toContain('.still-1280x800 ')
  })

  it('refuses a screen its world does not answer, naming the route', async () => {
    await expect(
      stillsOf(SERVER_REEL.world, [{ ...SERVER_REEL.desk, paths: ['/?v=people'] }]),
    ).rejects.toThrow('/v1/people is not in this picture')
  })

  it('refuses a browser the server has not signed in', async () => {
    await expect(
      stillsOf(SERVER_REEL.world, [{ ...SERVER_REEL.desk, device: 'dev_00000000' }]),
    ).rejects.toThrow('the server has no browser dev_00000000 signed in')
  })
})

describe('the stand-in document', () => {
  it('puts in what is not a node as its text, as a browser does', () => {
    const doc = new StillDocument()
    doc.body.append(null as unknown as string, 'x')
    expect(doc.body.textContent).toBe('nullx')
  })
})
