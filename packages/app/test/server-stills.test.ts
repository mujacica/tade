import { describe, expect, it } from 'vitest'
import { type Still, stillsOf } from '../../web/scripts/still.ts'
import { StillDocument } from '../../web/scripts/still-dom.ts'
import { pageReel } from '../scripts/page-svg.ts'
import {
  PAGE_REEL,
  type PageStill,
  SERVER_INBOX_PAGE,
  SERVER_INBOX_PHONE,
  SERVER_INTAKE_PAGE,
  SERVER_INTAKE_PHONE,
  SERVER_LAPTOP_PAGE,
  SERVER_LAPTOP_PHONE,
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
const PHONES: readonly PageStill[] = [SERVER_INBOX_PHONE, SERVER_LAPTOP_PHONE, SERVER_INTAKE_PHONE]

/** The names of the tab bar's tabs a still drew, in order, and the one lit. */
const tabsOf = (still: Still | undefined) => {
  const bar = (still?.body ?? '').match(/<nav[^>]*class="tabbar"[^>]*>[\s\S]*?<\/nav>/)?.[0] ?? ''
  const tabs = [...bar.matchAll(/<button[^>]*data-tab="([^"]+)"[^>]*>/g)]
  return {
    shown: !/^<nav[^>]*\shidden/.test(bar) && tabs.length > 0,
    lit: tabs.find((one) => one[0].includes('aria-current="page"'))?.[1],
  }
}

describe('the server desk’s stills', async () => {
  const [inbox, laptop, intake, inboxPhone, laptopPhone, intakePhone, agents, tade, setup, phone] =
    await stillsOf(SERVER_REEL.world, [
      ...PAGES.map((one) => one.visit),
      ...PHONES.map((one) => one.visit),
      { ...SERVER_REEL.desk, paths: ['/?v=agents', '/?v=tade', '/?v=setup'] },
      // tade.sh draws a named still's phone on the away view's phone: one of the server's browsers too.
      { ...PAGE_REEL.phone, paths: ['/'] },
    ])
  const all = [
    inbox,
    laptop,
    intake,
    inboxPhone,
    laptopPhone,
    intakePhone,
    agents,
    tade,
    setup,
    phone,
  ]

  it('says what each one shows, for anybody who cannot see it', () => {
    for (const one of [...PAGES, ...PHONES]) expect(one.about.length).toBeGreaterThan(40)
  })

  it('is the desk, signed in and linked, in the colours asked for', () => {
    for (const one of all) {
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
    expect(said).toContain('build-box up · 2 waiting')
    expect(said).toContain('Mac Studio up · 2 waiting')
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
    for (const one of all) expect(words(one)).not.toMatch(/\bnull\b|\bundefined\b/)
  })

  it('draws Setup as the one board, its count a number the server counted', () => {
    const said = words(setup)
    for (const group of ['Needed', 'Connections', 'Extras', 'All settings'])
      expect(said).toContain(group)
    // A row per tool server that signs in through a browser: Connect until it is, connected after.
    expect(said).toContain('Figma Connect')
    expect(said).toContain('Linear Connected, as you')
    // build-box's Setup is finished: nothing to do, and how many rows work.
    expect(said).toMatch(/Setup \d+ working/)
    expect(said).not.toMatch(/to do|undefined|NaN/)
    // The sidebar's count, on every still: empty or "n to do", never a word the data did not have.
    for (const one of all) {
      const count = [...(one?.body ?? '').matchAll(/data-count="setup"[^>]*>([^<]*)</g)]
      for (const [, text] of count) expect(text ?? '').toMatch(/^(\d+ to do)?$/)
    }
  })

  it('draws each phone still at a phone’s size, not the desk shrunk to one', () => {
    for (const one of [inboxPhone, laptopPhone, intakePhone]) {
      expect(one?.width).toBe(SERVER_REEL.phone.width)
      expect(one?.pointer).toBe('coarse')
    }
    expect(inbox?.width).toBe(SERVER_REEL.desk.width)
  })

  it('draws the Inbox on a phone: the tab bar with Inbox lit, and the machine pill', () => {
    expect(tabsOf(inboxPhone)).toEqual({ shown: true, lit: 'inbox' })
    const said = words(inboxPhone)
    expect(said).toContain('Draft the 4.2 release notes')
    expect(said).toContain('Push notifications arrive twice on Android')
    expect(said).toContain('Approve and start')
    expect(inboxPhone?.bodyClass.split(' ')).toContain('has-rail')
  })

  it('draws the laptop on a phone as the laptop’s screen alone, with what may be pressed there', () => {
    expect(laptopPhone?.bodyClass.split(' ')).toEqual(
      expect.arrayContaining(['has-rail', 'elsewhere']),
    )
    const said = words(laptopPhone)
    expect(said).toContain('Upgrade Stripe to v15')
    expect(said).toContain('Bash: npm i stripe@15')
    expect(said).toMatch(/Allow Deny Set aside Stop/)
  })

  it('draws Intake on a phone with the request pressed open, and More lit', () => {
    expect(tabsOf(intakePhone)).toEqual({ shown: true, lit: 'more' })
    // A phone shows the list or the request, and the press is what opened the request.
    expect(intakePhone?.body).toMatch(/class="split[^"]*\bpicked\b/)
    const said = words(intakePhone)
    expect(said).toContain('Approve and start')
    expect(said).toContain('Approve into the queue')
    expect(said).toContain('surfaces.intake.sources.github')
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

describe('Slack’s screen at a plain-http LAN address', async () => {
  const [lan] = await stillsOf({ ...SERVER_REEL.world, name: 'SERVER_DESK_ON_LAN' }, [
    { ...SERVER_REEL.desk, paths: ['/?v=setup&s=slack'] },
  ])

  it('offers no Add to Slack, says it needs an https address and where to give one, and keeps the steps by hand', () => {
    const said = words(lan)
    expect(lan?.body).toContain('data-slack="needs-https"')
    expect(said).toContain('Add to Slack needs an https address for this server')
    expect(said).toContain('Open Address')
    expect(said).toContain('By hand')
    expect(said).not.toMatch(/Add to Slack (?!needs)/)
    // The by-hand steps below, as they are.
    expect(lan?.body).toContain('name="hooks.slack"')
  })
})

describe('Setup › Models', async () => {
  const [models] = await stillsOf({ ...SERVER_REEL.world, name: 'SERVER_DESK_MODELS' }, [
    { ...SERVER_REEL.desk, paths: ['/?v=setup&s=models'] },
  ])

  it('says each way to a model and what pays for it, then who uses which, by kind, size and source', () => {
    const said = words(models)
    expect(said).toContain('Claude subscription · your Claude plan')
    expect(said).toContain('Anthropic key · pay per use, on the key')
    expect(said).toContain('Who uses which')
    expect(said).toContain('A project’s own route wins over these')
    for (const part of ['Kind of work', 'Size', 'Where it came from']) expect(said).toContain(part)
    for (const row of [
      'talking to Tade',
      'changing code',
      'research',
      'answers',
      'small tasks',
      'what Slack starts',
    ])
      expect(said).toContain(row)
    // Each is a choice among the routes, the one chosen selected, and each size
    // and the orchestrator expose their model, thinking, provider and account rows.
    expect(models?.body).toMatch(/data-route-row="workers\.roles\.answer"/)
    expect(models?.body).toMatch(/<option value="sonnet" selected/)
    for (const row of [
      'orchestrator.model',
      'orchestrator.thinking',
      'orchestrator.provider',
      'workers.sizes.small.model',
      'workers.sizes.small.thinking',
      'workers.sizes.small.provider',
      'workers.sizes.small.account',
      'workers.sizes.medium.model',
      'workers.sizes.large.model',
      'workers.sizes.large.thinking',
      'workers.sizes.large.account',
    ])
      expect(models?.body, row).toContain(`data-route-row="${row}"`)
  })
})

describe('Settings, on its Server page', async () => {
  const [settings] = await stillsOf(SERVER_REEL.world, [
    { ...SERVER_REEL.desk, paths: ['/?v=settings'] },
  ])

  it('draws the five questions and Server, opens on Server, and links its lists as pages', () => {
    const said = words(settings)
    for (const title of ['Agents', 'Talking to Tade', 'Away &amp; notifications', 'This machine'])
      expect(settings?.body).toContain(`>${title}</button>`)
    expect(settings?.body).toMatch(/data-page="server"[^>]*aria-current="true"/)
    // Its card: what every box may reach and what a person may spend, never folded away.
    expect(said).toContain('github.com:443 registry.npmjs.org:443')
    for (const heading of ['Boxes', 'Money', 'Keeping', 'Intake'])
      expect(settings?.body).toContain(`data-section="${heading}"`)
    for (const view of ['intake', 'grants', 'people'])
      expect(settings?.body).toContain(`data-go="${view}"`)
    // One source's rows are Intake's own page, never a second copy here.
    expect(settings?.body).not.toContain('data-path="surfaces.intake.sources.github.accept"')
  })
})

describe('a Slack app made before the scopes a press needs', async () => {
  const [lacking] = await stillsOf({ ...SERVER_REEL.world, name: 'SERVER_DESK_SLACK_LACKING' }, [
    { ...SERVER_REEL.desk, paths: ['/?v=setup&s=slack'] },
  ])

  it('says so on the card, with the manifest to remake it from, and marks its row stopped', () => {
    const said = words(lacking)
    expect(said).toContain(
      'This app is missing channels:read and groups:read: remake it from the manifest.',
    )
    expect(lacking?.body).toMatch(
      /<a class="btn primary" href="https:\/\/api\.slack\.com\/apps\?new_app=1&amp;manifest_json=[^"]*channels%3Aread[^"]*groups%3Aread/,
    )
    expect(lacking?.body).toMatch(/data-step="slack" data-state="failed"/)
  })
})

describe('the stand-in document', () => {
  it('puts in what is not a node as its text, as a browser does', () => {
    const doc = new StillDocument()
    doc.body.append(null as unknown as string, 'x')
    expect(doc.body.textContent).toBe('nullx')
  })
})
