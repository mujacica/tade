// What a real browser is asked, and how a run of it is reported.
//
// **Pure, and that is the point.** The offline suite cannot drive a browser, so
// what it holds instead is how a run is reported: **a run with no browser on the
// machine is `unrun`, with a reason, and the word `pass` appears nowhere in it.**
//
// A missing browser must never read as a passing suite. That is the whole
// failure mode this file exists to make impossible: an a11y harness that
// silently did nothing is worse than none, because the badge says otherwise.
//
// `scripts/browser-desk*.ts` are what run it. Nothing here imports a browser, a
// test runner or a `node:` module.

export type Verdict = 'pass' | 'fail' | 'unrun'

export interface Finding {
  /** What was asked, in a word: `axe`, `landmarks`, `sideways`, `targets`. */
  check: string
  /** Which screen and which width, or `—` for a check about the whole run. */
  where: string
  verdict: Verdict
  /** What happened, in a sentence. For `unrun`, **why** it could not be asked. */
  said: string
}

/** Text the page may draw cut, how, and what shows the whole of it. */
export interface Cut {
  /** The rule's selector, exactly as the stylesheet writes it. */
  selector: string
  /** A fold to a few lines, or one line with an ellipsis. */
  how: 'clamp' | 'ellipsis'
  /**
   * The mark that must be drawn right after it, opening the whole — or null
   * where the whole is somewhere a press takes you rather than beside it.
   */
  mark: string | null
}

/**
 * **The only text the away view draws cut**, each a press from the whole of it.
 *
 * Everything else wraps: the person asked for no truncation on the web view
 * or the phone, and the harness's `cut` check and `wraps.test.ts` fail on any
 * other rule or element with `text-overflow: ellipsis` or a line clamp. An
 * entry here is a decision, with its reason beside it — never a way to quiet
 * the check.
 */
export const CUT_ALLOWED: readonly Cut[] = [
  // What a skill does, in the list a slash opens over a box: one line each, asked
  // for on 2026-12-28. The row the arrows are on, and one that is off, wrap whole.
  { selector: '.trigger-about', how: 'ellipsis', mark: null },
  // A call's line of over 240 characters while its row is closed, with `more`
  // beside it; opening the row opens the line whole (`foldIn`, conversation.js).
  { selector: '.ui-call-words.is-folded', how: 'clamp', mark: '.ui-call-more' },
  // The Desk's: what an agent was asked, over 420 characters, with `Show all`
  // under it that opens every character in place (`foldable`, next/make.js).
  { selector: '.fold-text.is-folded', how: 'clamp', mark: 'button.more' },
  // A thread's title on its row, and who spoke last and what on the line under it,
  // one line each as Claude Desktop's list draws them (design `threads-ux-pass` §4.1,
  // asked for on 28 Dec): the row's title says the title and how it began whole on
  // hover, and pressing it opens the thread, where every word wraps.
  { selector: '.th-r1 b', how: 'ellipsis', mark: null },
  { selector: '.th-r2', how: 'ellipsis', mark: null },
  // A channel's name in its group's head: the head opens the channel's page, named whole.
  { selector: 'a.th-group-hd > :nth-child(2)', how: 'ellipsis', mark: null },
  // The newest thing said in a channel, under its name on a phone (design `slack-channels-design`
  // §5): one line a channel, and the row opens the channel, where every word of it wraps.
  { selector: '.th-one .th-group-sub:not(:empty)', how: 'ellipsis', mark: null },
  // What is happening under a channel's message, on the one line that opens its thread; the way
  // back to a channel by its name; and who a box's words go to and on what. Each is titled whole,
  // and its press opens what says it whole.
  { selector: '.th-root-foot > .th-st', how: 'ellipsis', mark: null },
  { selector: '.th-to-chan .btn-words', how: 'ellipsis', mark: null },
  { selector: ':is(.th-chip-who, .th-chip-model) .btn-words', how: 'ellipsis', mark: null },
  // What an agent is doing, on one line of its row in the Inbox: the person asked
  // on 2026-12-06 for one plain line per agent, so a screen holds many. Its row
  // opens the agent, where all of it is. A command is never cut where its row
  // offers Allow (`.row.is-command .s` wraps, `ROW_COMMAND` in next/inbox.js).
  { selector: '.row .s', how: 'ellipsis', mark: null },
  // One compact row per result in Find — name, where, what — asked for on
  // 2026-12-06 like the window's own ctrl+k; the press opens it whole.
  { selector: '.hit > *', how: 'ellipsis', mark: null },
  // A row's first line, its name, project and age, in the Ledger's rows of one
  // line (the Away spike's piece 8, the look the person chose on 16 Dec): the row
  // opens the agent, where its name is whole.
  { selector: '.row-1', how: 'ellipsis', mark: null },
  // What the last answer did, one line over the Inbox's next card (asked for on 31 Dec): its title
  // is all the machine said and where, and one it refused wraps, whole.
  { selector: '.card-did:not(.is-bad) > span', how: 'ellipsis', mark: null },
  // What an item Up next on the Inbox's card asks, on one line under its name, as
  // the design the person chose for the Inbox on 17 Dec draws it: the row puts
  // that item on the card, where every word of it is (`inbox-card.js`).
  { selector: '.up-s', how: 'ellipsis', mark: null },
  // The phone's machine pill (the machine rail, the spike's piece 9): its spoken
  // name says the machine whole, and pressing it opens the sheet of machines.
  { selector: '.machine-pill .pill-name', how: 'ellipsis', mark: null },
  // The redesign (2026-12-18, the mock the person approved), as the window's own
  // regions cut a name to their width: each one opens what it names whole.
  // A machine's name under its tile on the rail; its label and title say it whole.
  { selector: '.rail-tip', how: 'ellipsis', mark: null },
  // One row under a machine's name (asked for by the person, 31 Dec): whole parts go first, so only
  // one too long by itself ends in dots. The row's title and its spoken name say all of it.
  { selector: '.line-part', how: 'ellipsis', mark: null },
  // The machine's own name over it, and an orchestrator's on its row: one row each, titled whole.
  { selector: '.m-words > b', how: 'ellipsis', mark: null },
  { selector: '.drawer-tade .m-words', how: 'ellipsis', mark: null },
  // Find's own words on its press, which opens Find.
  { selector: '.find-press .btn-words', how: 'ellipsis', mark: null },
  // A filter's words on its chip, on one line so a project's name never breaks at its
  // hyphen (d3efdd835, 30 Dec): its title says it whole, and the press opens the picker.
  { selector: '.pick-press .btn-words', how: 'ellipsis', mark: null },
  // The project the sidebar is of, said whole on its tab along the top.
  { selector: '.side-title', how: 'ellipsis', mark: null },
  // An agent's name on line one, beside its tokens: the row opens the name whole.
  { selector: '.ag-1 b', how: 'ellipsis', mark: null },
  // What it is doing on line two, shortened so its time and cost stay beside it.
  { selector: '.ag-w', how: 'ellipsis', mark: null },
  // The project beside an agent's name in the team panel, and the orchestrator's name heading
  // it: the row's label and the press's title say each whole (`team-screen.js`).
  { selector: '.team-row .team-project', how: 'ellipsis', mark: null },
  { selector: '.team-boss > b', how: 'ellipsis', mark: null },
  // An agent's name under its circle in the graph over a conversation: its press's title says it
  // whole, and so does the box it opens. What the orchestrator does is in its own title.
  { selector: '.tg-name', how: 'ellipsis', mark: null },
  { selector: '.tg-now', how: 'ellipsis', mark: null },
  // Queued work down the side, as the window's tree: the row opens it, where why it waits and
  // what its agent will be told are whole.
  { selector: '.qi b', how: 'ellipsis', mark: null },
  { selector: '.qi-why > span:last-child', how: 'ellipsis', mark: null },
  { selector: '.qi-told > span:last-child', how: 'ellipsis', mark: null },
  // A name in the drawing of a queued task's chain, two lines of a box of one size: pressing the
  // box opens that task, whose head says it whole, and so does the box's title (`queue-graph.js`).
  { selector: '.qp-chain .qg-box b', how: 'clamp', mark: null },
  // An automation's name and when down the side; its menu is headed by every word of its name.
  { selector: '.ci-w > *', how: 'ellipsis', mark: null },
  // What a heading says at its right (a branch and its commit beside GIT, `vs main`), opened by it.
  { selector: '.sb-r', how: 'ellipsis', mark: null },
  // A path, a commit or a branch down a section of the side: each opens whole in the pane.
  { selector: '.wr-n', how: 'ellipsis', mark: null },
  { selector: '.wb-w > *', how: 'ellipsis', mark: null },
  { selector: '.w-facts dd', how: 'ellipsis', mark: null },
  // The phone agent's model or thinking value: a long one ends in an ellipsis;
  // its press opens the list, where the current choice and every choice read whole.
  { selector: '.agent-bar .vital-said', how: 'ellipsis', mark: null },
  // The phone's compact agent title: the whole name is its title and the
  // heading of its menu, while the strip keeps every action one finger away.
  { selector: '.agent-bar.is-compact .mh h2', how: 'ellipsis', mark: null },
  // The newest thing the orchestrator said, on the one line it folds to (asked for by the person,
  // 30 Dec, "collapse to one line on the bottom with latest update"): the line opens it whole.
  { selector: '.talk-newest', how: 'ellipsis', mark: null },
  // A thread's or a channel's head, one compact row as an agent's (Amir, 30 Dec: the meta line
  // drawn a letter a line, the title half the Duo): its name on one line, and one quiet line
  // under it — its agent's state, model, account, count and channel. Each says itself whole as
  // its title, and the thread's ⋯ menu and its channel's page say and change every part.
  { selector: '.th-grid .th-hd h3', how: 'ellipsis', mark: null },
  { selector: '.th-meta', how: 'ellipsis', mark: null },
  { selector: '.threads-screen > .mh > .sub', how: 'ellipsis', mark: null },
  { selector: '.th-in-head > .mh > h2', how: 'ellipsis', mark: null },
  // An agent's name on its one line over the work: the same title, shortened first.
  { selector: '.wtop .mh h2', how: 'ellipsis', mark: null },
  // The same name on the line over the work of a low screen (`is-line`), which
  // drew it a letter a line where the press beside it was wide (26 Dec): it opens
  // what is known of the agent, under its whole name.
  { selector: '.is-line .about-name h2', how: 'ellipsis', mark: null },
]

/** What `CUT` found: each element drawn cut, each rule asking to, and the folds with their mark. */
export interface Clipped {
  cut: string[]
  rules: string[]
  folds: number
}

/** What the `cut` check says of a screen. */
export function cutFound(found: Clipped): { verdict: 'pass' | 'fail'; said: string } {
  const cuts = [...found.cut, ...found.rules.map((one) => `a rule asks for it: ${one}`)]
  return cuts.length > 0
    ? { verdict: 'fail', said: cuts.slice(0, 4).join('; ') }
    : {
        verdict: 'pass',
        said: `nothing cut; ${found.folds} folded with the mark that opens them`,
      }
}

/**
 * A panel inside the device's bands. A Duo's head is deliberately drawn from
 * 76px beside its status pill, which reserves 192px on a narrow screen and
 * 138px on a wide one; a panel reaching that right-hand region must have its
 * top at 76px or greater. Every other screen keeps its full top inset.
 */
export function insideSafeArea(
  box: { left: number; top: number; right: number; bottom: number },
  size: { width: number; height: number; insets: readonly [number, number, number, number] },
  brow: boolean,
): boolean {
  const [top, right, bottom, left] = size.insets
  const pill = brow ? size.width - (size.width <= 560 ? 192 : 138) : -Infinity
  const topClear = brow ? box.top >= 76 - 0.5 || box.right <= pill + 0.5 : box.top >= top
  return (
    box.left >= left &&
    box.top >= 0 &&
    topClear &&
    box.right <= size.width - right + 0.5 &&
    box.bottom <= size.height - bottom + 0.5
  )
}

/**
 * The steps nothing in this repository can take, written down so that a green
 * run is not read as more than it is.
 *
 * **A browser emulating a phone is not a phone.** Headless Chromium
 * registers a worker and loads offline, and none of that is evidence about
 * Safari's *Add to Home Screen*, about which icon iOS actually picks, about
 * what an installed window looks like with a notch in it, or about what
 * happens to a shell on a phone that has been in a drawer for a fortnight.
 * Those are a person's, and the honest thing is to say which rather than to
 * let the report imply they were covered.
 *
 * Printed at the end of every report, pass or fail, and counted as nothing:
 * `worstOf` never sees them.
 */
export const MANUAL: readonly string[] = [
  'On a real iPhone, over the https name (tailscale serve, or a proxy named in Trusted hostnames): Share → Add to Home Screen. The icon should be the amber mark on the dark ground, not a screenshot of the page.',
  'Open it from the home screen. It should have no Safari address bar, and the status bar should be dark rather than white.',
  'Pair it there. A device paired on localhost has no session on the https name — that is the host binding working, not a bug.',
  'Turn the phone to airplane mode and open it again. It should draw the page and say it cannot reach the machine; with Keep its last view on, it should say when it last could and what it then knew.',
  'Turn Install the page off at the machine, restart Tade, and open the phone once with a signal. The app should stop working offline from then on — a 404 would not have done that.',
  'Sign the device out, then look at Settings → Safari → Advanced → Website Data for the origin. What is left should be the page and nothing of the work.',
  // **Notifications, and every step of this one is a person's.** Nothing
  // offline can deliver a push: it needs a VAPID key of the owner's, a real
  // push service's cooperation and a permission only somebody holding the
  // phone can grant. `push-out.test.ts` checks the protocol against
  // `node:crypto` and `web-push.test.ts` checks the wiring against a push
  // service that is not one; what is left is whether Apple accepts it, which
  // is this.
  'Turn Get notifications on at the machine. On the installed app, open This device under Settings and the rest, and turn notifications on. iOS should raise its own permission prompt — in Safari’s tab rather than the installed app it should not, and the page should say why instead of looking broken.',
  'Lock the phone and make something want you: start an agent on a task whose tools need approving. One notification should arrive, saying how many pieces of work want you and naming nothing — no project, no task, no title.',
  'Turn Get work names in them on at the machine and do it again. The name should appear; with it off, it should not.',
  'Tap the notification. It should open the app where it was, not a new window and not the root of a browser.',
  'Close Tade and make something else happen: on a Mac, quit the window; on a box where `tade serve` runs under the unit `tade host service` wrote, `systemctl --user stop tade.service` first, and `systemctl --user start tade.service` once you have looked. Nothing should arrive while it is closed — nothing of Tade’s runs to send it — and nothing is caught up when it comes back.',
  'Sign the device out at the machine and make something happen. Nothing should arrive, with the phone never asked anything.',
]

/**
 * The two versions the harness's verdicts were written against, exactly.
 *
 * Both are pinned dev dependencies of @tade/web, held to these constants by
 * `browser.test.ts`, so the machine's install cannot decide the verdict:
 * axe-core 4.14.0 made `label-content-name-mismatch` serious, and the same page
 * went from passing to 93 failures with nobody changing a line of it. axe-core
 * is refused when it differs, because its rules *are* the verdict; Playwright
 * only drives the browser, so its version is pinned but not checked.
 */
export const AXE_CORE = '4.14.1'
export const PLAYWRIGHT_AT = '1.64.1'
export const INSTALL = 'pnpm install && pnpm exec playwright install chromium'

/** Why the harness will not run under the axe-core this machine has, or null when it will. */
export function axeRefused(installed: string): string | null {
  if (installed === AXE_CORE) return null
  return `axe-core ${installed} is installed and this harness is held to ${AXE_CORE}, whose rules its verdicts were written against — a different axe-core answers a different question about the same page. Install the pinned one: ${INSTALL}`
}

/** The worst thing in a report, which is what an exit code is made of. */
export function worstOf(findings: readonly Finding[]): Verdict {
  if (findings.some((one) => one.verdict === 'fail')) return 'fail'
  if (findings.length === 0 || findings.every((one) => one.verdict === 'unrun')) return 'unrun'
  return findings.some((one) => one.verdict === 'unrun') ? 'unrun' : 'pass'
}

/**
 * The report, as text.
 *
 * The check column is as wide as the longest name there is, so a row does not
 * push the ones beside it out of line — a report somebody skims is one whose
 * columns line up.
 *
 * The last line is the one somebody reads, and it says `unrun` where anything
 * was — never `pass` with a footnote, because a footnote is what gets quoted
 * as a green run.
 */
export function sayReport(findings: readonly Finding[]): string {
  const rows = findings.map(
    (one) =>
      `  ${one.verdict.padEnd(6)} ${one.check.padEnd(12)} ${one.where.padEnd(28)} ${one.said}`,
  )
  const worst = worstOf(findings)
  const counts = (['pass', 'fail', 'unrun'] as const)
    .map((verdict) => `${findings.filter((one) => one.verdict === verdict).length} ${verdict}`)
    .join(' · ')
  return [
    'the away view, in a real browser',
    ...rows,
    '',
    // **Not findings, and never counted as any.** A browser emulating a phone
    // is not a phone, and the report says which steps are still somebody's.
    'asked of a person, not of this harness:',
    ...MANUAL.map((step) => `  · ${step}`),
    '',
    `${counts}`,
    worst === 'unrun'
      ? 'UNRUN — something could not be asked, so this is not a pass'
      : worst === 'fail'
        ? 'FAILED'
        : 'PASSED',
  ].join('\n')
}

/** `0` for a pass, `1` for a failure, `2` for a run that could not be made. */
export function exitFor(worst: Verdict): number {
  return worst === 'pass' ? 0 : worst === 'fail' ? 1 : 2
}

/**
 * One line of what went wrong, which is what a row in the report has width
 * for.
 *
 * Here rather than in each script because both of them had their own copy, and
 * two spellings of "the first line of the message" is the sort of difference
 * nobody notices until one of them starts printing a stack trace into a table.
 */
export function said(problem: unknown): string {
  return problem instanceof Error ? (problem.message.split('\n')[0] ?? '') : String(problem)
}

/** `env(safe-area-inset-x)` and `env(safe-area-inset-x, fallback)`, in any spacing. */
const ENV = /env\(\s*safe-area-inset-(top|right|bottom|left)\s*(?:,[^()]*(?:\([^()]*\)[^()]*)*)?\)/g

/**
 * A stylesheet with every inset turned into a custom property the harness sets
 * on the root, so the shipped rules are laid out with the phone's bands in
 * them. Nothing else in the sheet changes.
 */
export function insetsAsVars(css: string): string {
  return css.replace(ENV, (_, side: string) => `var(--duo-inset-${side}, 0px)`)
}
