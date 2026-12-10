// Connecting a source of work, step by step: what the
// guided page says and offers, as a pure fold over a look.
//
// **Each source's page is one fold over what is true now** — what is kept in
// the config and what the source says when asked — and never a record of how
// far somebody got: a step is done when the thing it is for is true, so an App
// deleted on GitHub reads as not made again. One line a step and at most one
// press, and every press asks for something and says what.
//
// **What connecting does not do: grant anybody anything.** It makes the forge
// read as the App — the review watches' too — and nothing more: a webhook is a
// Tade Server's (design §16), so an App made here is made with none.
//
// GitHub is the source this builds: a page of its own, saying what it may be
// asked (`CONNECT_FLOWS`). Connecting Slack and Linear is a Tade Server's
// (design §16), whose own setup keeps their apps.

/** The sources a page here connects. Only what is built: a row is a promise. */
export const CONNECT_SOURCES = ['github'] as const
export type ConnectSource = (typeof CONNECT_SOURCES)[number]

/** Each source as a heading says it. */
export const CONNECT_TITLES: Readonly<Record<ConnectSource, string>> = {
  github: 'GitHub',
}

/** How long a one-time word the owner minted is good for. GitHub gives its code an hour. */
export const CONNECT_STATE_MS = 10 * 60_000

/**
 * What one press on a page asks for: making the app, keeping what the source
 * showed the person and hands over no other way, or installing it.
 */
export type ConnectPress = 'make' | 'keep' | 'install'

/** Where a source sends the browser back after a press: once the app is made, once it is installed. */
export type ConnectBack = 'made' | 'installed'

/**
 * What each source's page may be asked, and how the source answers.
 *
 * - `presses`: the presses it has, each a route of its own.
 * - `backs`: where the source sends the browser back, each a route answered
 *   only for a one-time word a press minted (`made` follows `make`,
 *   `installed` follows `install`). A press with no back mints no word: a
 *   word nothing will bring back is one more thing to hold for nothing.
 * - `goes`: the hosts a press may send a browser to, which another machine's
 *   answer is held to before this one opens anything.
 */
export const CONNECT_FLOWS: Readonly<
  Record<
    ConnectSource,
    {
      presses: readonly ConnectPress[]
      backs: readonly ConnectBack[]
      goes: readonly string[]
    }
  >
> = {
  github: {
    presses: ['make', 'install'],
    backs: ['made', 'installed'],
    goes: ['github.com'],
  },
}

/** The press a source sending the browser back follows. */
export function pressBefore(back: ConnectBack): ConnectPress {
  return back === 'made' ? 'make' : 'install'
}

/**
 * What a press may carry, by name: an App's name and organisation for
 * GitHub's making. The rest are the boxes another machine's older Tade may
 * still draw on its Slack or Linear page, which a link carries.
 */
export const CONNECT_FIELDS = [
  'name',
  'organisation',
  'signing_secret',
  'client_id',
  'client_secret',
  'token',
] as const
export type ConnectFieldName = (typeof CONNECT_FIELDS)[number]

/** One box a press carries, as the page draws it. */
export interface ConnectField {
  name: ConnectFieldName
  label: string
  /** A credential: typed into a box that hides it, and never drawn back. */
  secret: boolean
  placeholder?: string
}

/** What the page knows of GitHub now. */
export interface GithubLook {
  /** This machine's public name, where it has one: what the App's name is suggested from. */
  publicName: string | null
  /** The App kept in the config, where one is: its id, and its slug where kept. */
  app: { id: string; slug: string | null } | null
  /**
   * Where GitHub says the App is installed — each account and how many of its
   * repositories (`all`, or a count) — or why that could not be asked, or null
   * where there is no App to ask about.
   */
  installed:
    | readonly { account: string; repositories: 'all' | number }[]
    | { problem: string }
    | null
}

/**
 * One step of a page: what it is for, whether it is true, its line, and its
 * one press. `keep` and `deliveries` are steps only another machine's older
 * Tade still draws.
 */
export interface ConnectStep {
  id: 'make' | 'keep' | 'install' | 'deliveries'
  title: string
  done: boolean
  /** One line: what is true, or what the press will do. */
  said: string
  press?: {
    act: ConnectPress
    label: string
    /** The boxes it carries, where it carries any. */
    fields?: readonly ConnectField[]
    /** What pressing it again replaces, said under it once the step is done. */
    replaces?: string
  }
}

/** One source's page. */
export interface ConnectPage {
  source: ConnectSource
  title: string
  steps: readonly ConnectStep[]
  /** What the app may write anywhere, said under what making it asks for. */
  writes: string
}

/**
 * GitHub's page: make the App, then install it.
 *
 * The press to make one is offered again once one is kept, as "make another",
 * because an App deleted on GitHub keeps its id here and only the source can
 * say it is gone (`installed` then carries the problem); the page that answers
 * the press says what making one replaces.
 */
export function githubPage(look: GithubLook): ConnectPage {
  const made = look.app !== null
  const installs = Array.isArray(look.installed) ? look.installed : []
  const readable = installs.filter((one) => one.repositories === 'all' || one.repositories > 0)
  const problem =
    look.installed !== null && !Array.isArray(look.installed)
      ? (look.installed as { problem: string }).problem
      : null
  const steps: ConnectStep[] = [
    {
      id: 'make',
      title: 'Make a GitHub App',
      done: made,
      said: made
        ? `kept here: GitHub App ${look.app?.slug ?? look.app?.id}, which may read and never write`
        : 'one App in your GitHub account that may read issues, reviews and CI on the repositories you pick, and write nothing anywhere',
      press: {
        act: 'make',
        label: made ? 'Make another' : 'Make it on GitHub',
        fields: [
          {
            name: 'name',
            label: 'Name on GitHub',
            secret: false,
            placeholder: look.publicName ? `Tade ${look.publicName.split('.')[0] ?? ''}` : 'Tade',
          },
          {
            name: 'organisation',
            label: 'Under an organisation',
            secret: false,
            placeholder: 'your own account',
          },
        ],
        replaces:
          'Making another replaces the App kept here; the old one stays on GitHub until you delete it there.',
      },
    },
    {
      id: 'install',
      title: 'Install it on your repositories',
      done: readable.length > 0,
      said: !made
        ? 'once it is made: pick which repositories it may read'
        : problem !== null
          ? `GitHub could not be asked where it is installed: ${problem}`
          : readable.length === 0
            ? 'installed nowhere yet: pick which repositories it may read'
            : `installed on ${readable.map(installedSaid).join(', ')}`,
      ...(made && look.app?.slug
        ? {
            press: {
              act: 'install' as const,
              label: readable.length > 0 ? 'Change repositories' : 'Install it on GitHub',
            },
          }
        : {}),
    },
  ]
  return {
    source: 'github',
    title: CONNECT_TITLES.github,
    steps,
    writes: 'Nothing it may do writes anything; replies and pushes stay yours.',
  }
}

function installedSaid(one: { account: string; repositories: 'all' | number }): string {
  const what =
    one.repositories === 'all'
      ? 'every repository'
      : `${one.repositories} ${one.repositories === 1 ? 'repository' : 'repositories'}`
  return `${what} of ${one.account}`
}

/**
 * Said where the pages are offered, once: who may use them, and what they
 * cannot do.
 *
 * **On this machine's own door they ask for no session** — they are opened in
 * whatever browser is here, or through another machine's link, neither of
 * which holds one — **but every press carries a ticket** the link was opened
 * with (`connect-tickets.ts` in `@tade/web`), so another account on this
 * machine, which reaches the same loopback port, cannot replace an App or a
 * signing secret with its own. Said here, where somebody decides to use them.
 */
export const CONNECT_IS_HERE =
  'These pages answer on this machine’s own door — here, or through SSH — opened from a link with a ticket on it: `tade web connect`, Open or Copy here, or `tade remote connect` on another of your machines. Anywhere else only your own device reaches them, under its session and passkey. Connecting lets Tade read; it grants nobody anything: whose words count and whether Tade may answer are still yours to write, wherever intake runs — on a Tade Server, or in Settings › Intake on a Tade that loads an intake watch.'

/** Said where a press on this machine's own door carried no ticket that holds. */
export const CONNECT_UNTICKETED =
  'this page was opened without a ticket, or its ticket ran out: open it again from `tade web connect`, or Open beside Connect in Settings, which put one on the link'
