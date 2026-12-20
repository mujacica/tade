// The guided Setup's words and order, for the page (`setup-view.js`): which
// screen follows which, what a refusal means in a person's words and what to
// do about it, and how long a sign-in still waits.
//
// **An error is said where it happened, as what happened and what to do**
// (`explain`): the server's or a program's own words are never thrown away —
// they go under Details, collapsed — but they are never the first thing a
// person reads either. A refusal nothing here recognises is said as itself:
// a guess at a cause would be worse than the true words.
//
// Pure: no DOM, no clock, no import (`test/desk-setup-flow.test.ts`).

/** The six steps, in the order they are walked (`wizard.ts`'s `WIZARD`). */
export const STEPS = ['node', 'models', 'github', 'address', 'apps', 'extras']

/** The screens of Setup: the welcome, a step each, and the checklist at the end. */
export const SCREENS = ['welcome', ...STEPS, 'done']

/** The screen after this one, as Continue and Skip move. */
export function screenAfter(screen) {
  const at = SCREENS.indexOf(screen)
  return at < 0 || at >= SCREENS.length - 1 ? 'done' : SCREENS[at + 1]
}

/**
 * The screen Setup opens on: the one asked for, else the welcome until any
 * step is done, else the checklist — which says what still holds it up, so a
 * server waiting only on its node is never walked through the welcome again.
 */
export function screenOf(asked, wizard) {
  if (SCREENS.includes(asked)) return asked
  return (wizard?.done ?? 0) > 0 ? 'done' : 'welcome'
}

/** "Step 3 of 6 · recommended", for a step's screen. */
export function stepLine(wizard, id, also = null) {
  const at = STEPS.indexOf(id)
  const step = wizard.steps.find((one) => one.id === id)
  return [`Step ${at + 1} of ${STEPS.length}`, also ?? step?.need].filter(Boolean).join(' · ')
}

/** What a step is for, as the next thing to do: For you's "Finish setup" card says it. */
export const NEXT_SAID = {
  node: 'Link a node, so your agents have somewhere to run.',
  models: 'Pick how your agents think.',
  github: 'Let Tade read and push your code.',
  address: 'Give your server a name, so your phone can reach it.',
  apps: 'Talk to Tade from Slack, Linear or Jira, turn Sentry issues into tasks, and let agents read Notion.',
  extras: 'Turn on error reports and second opinions.',
}

/** How long a sign-in still waits, as the page says it: "waits 9:12 more". */
export function waitsSaid(msLeft) {
  if (msLeft <= 0) return 'The sign-in ran out. Start again.'
  const seconds = Math.ceil(msLeft / 1000)
  return `waits ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} more`
}

/**
 * The desk's "Restart now", across the restart: asked every `everyMs` until
 * the server answers as **another start** of itself (`boot`, `GET /v1/setup`)
 * — the one thing that says it restarted, since the process asked is the one
 * the restart stops and may never answer. While it is down, `read` throws or
 * answers null (a proxy's 502), and that is the restart, never a failure; an
 * answer from the same start is the old process still going. A server too old
 * to say its start is back once nothing waits on a restart. What a read threw
 * last is said if it never comes back. `now` and `sleep`
 * are handed in: this file reads no clock.
 */
export async function restartSeen({ was, read, sleep, now, waitMs = 90_000, everyMs = 2_000 }) {
  const until = now() + waitMs
  /** The last thing a read threw: the restart while it is down, and said if the server never comes back. */
  let last = null
  while (now() < until) {
    await sleep(everyMs)
    let got = null
    try {
      got = await read()
    } catch (error) {
      last = error
    }
    if (!got) continue
    const back = got.boot ? got.boot !== was : got.restart?.pending.length === 0
    if (!back) continue
    const waits = got.restart?.pending ?? []
    return waits.length === 0
      ? { ok: 'Restarted. Every change is in use.', got }
      : { ok: `Restarted. Still waiting on a restart: ${waits.join(', ')}.`, got }
  }
  const why = last ? `: ${last?.message ?? last}` : ''
  throw new Error(`The server did not come back within ${Math.round(waitMs / 1000)} seconds${why}`)
}

/**
 * What signs in to each account, by the account's name (`SIGN_INS`): the
 * vendor's own program, run in a box on the node, named in the words about it.
 */
const PROGRAMS = { claude: 'Claude Code', chatgpt: 'Codex' }

/** Whose sign-in page each account's program sends the person to. */
const VENDORS = { claude: 'Claude', chatgpt: 'ChatGPT' }

/** The stages a sign-in's node reports (`SIGN_IN_STAGES`), then the server's own last one. */
const STAGE_ORDER = ['typed', 'checking', 'token', 'kept', 'done']

/**
 * A sign-in being finished, a line per stage as it happens: each `done`,
 * `now`, `later` or — where it stopped — `failed`. `at` is the stage its node
 * last said (`waiting` is the code not yet typed, so the first stage is under
 * way), or `done`; `ms` is how long it has been there and `within` that
 * stage's own deadline. `device` is a sign-in whose code the person entered
 * on the vendor's page, so nothing is pasted.
 */
export function signInStages({
  account,
  device = false,
  at,
  ms = 0,
  within = null,
  failed = false,
}) {
  const vendor = VENDORS[account] ?? 'The vendor'
  const labels = device
    ? [
        'Told the box you entered the code',
        `${vendor} finishing the sign-in`,
        'Sign-in received',
        'Sign-in saved',
        'Signed in',
      ]
    : [
        'Code sent to the box',
        `${vendor} checking the code`,
        'Token received',
        'Token saved',
        'Signed in',
      ]
  const now = Math.max(0, STAGE_ORDER.indexOf(at === 'waiting' ? 'typed' : at))
  return labels.map((label, i) => {
    if (at === 'done' || i < now) return { label, state: 'done', note: null }
    if (i > now) return { label, state: 'later', note: null }
    const seconds = Math.floor(ms / 1000)
    const note = within === null ? `${seconds} s` : `${seconds} s of ${Math.round(within / 1000)} s`
    return { label, state: failed ? 'failed' : 'now', note: failed ? null : note }
  })
}

/**
 * A refusal in words a person acts on: `said`, what happened; `fix`, what to
 * do; `details`, the words it came in, where they say more than `said` does.
 * `about` names what was being done (`account` for a sign-in).
 */
export function explain(why, about = {}) {
  const raw = String(why ?? '').trim()
  const program = PROGRAMS[about.account] ?? 'The sign-in program'
  const shaped = (said, fix) => ({ said, fix, details: raw === '' || raw === said ? null : raw })

  if (raw === '')
    return shaped('That did not work, and the server said nothing more.', 'Try again.')
  // This machine's node, as the server found it (`localNode`, `NO_NODE`): before anything else
  // matches a word of them, because "not connected" is no timeout and "no box" no missing program.
  if (/refuses its sessions/.test(raw))
    return shaped(
      'The node on this machine is running, but this server refuses it.',
      'Link it again: move its device.json aside, run the line below on the server, restart tade-node, then try again.',
    )
  if (/linked but not connected/.test(raw))
    return shaped(
      'The node on this machine is linked, but not connected now.',
      'Start it on the server with `systemctl --user start tade-node`, then try again. Its log says why it stopped: `journalctl --user -u tade-node`.',
    )
  if (/node on this machine is not linked|no node is linked/.test(raw))
    return shaped(
      'No node is linked yet, so nothing runs here.',
      'Run the line below on the server, start tade-node, then try again.',
    )
  if (/was not told where the node on this machine lives|takes no devices/.test(raw))
    return shaped(
      'This server doesn’t know of a node on its machine.',
      'Install one with the server install, or link a node from another machine, then try again.',
    )
  const vendor = VENDORS[about.account] ?? 'The vendor'
  if (/did not take the code/.test(raw))
    return shaped(
      `${program} didn’t take the code.`,
      'Start again, and paste the whole code from the sign-in page in one go.',
    )
  if (
    /says the code was refused/.test(raw) &&
    /EAI_AGAIN|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|couldn.t get an answer|internet connection/i.test(
      raw,
    )
  )
    return shaped(
      `${program} couldn’t reach ${vendor} from its box to check the code.`,
      `Check the server’s internet connection, then start again. If it says this again, the box’s way out isn’t letting it reach ${vendor}: Details has its words.`,
    )
  if (/says the code was refused/.test(raw))
    return shaped(
      `${vendor} refused the code.`,
      'A code works once, only for the sign-in it came from: start again and paste the new one.',
    )
  if (/did not give a token within|did not give it was signed in within/.test(raw))
    return shaped(
      `${program} took the code but didn’t finish signing in.`,
      `It may not reach ${vendor} from its box. Start again; if it stops here again, check the server’s internet connection.`,
    )
  if (/\(127\)|not found|ENOENT|command not found/i.test(raw) && about.account)
    return shaped(
      `${program} isn’t installed on this server.`,
      `Install ${program} on the server, then press Try again.`,
    )
  if (/did not take that key/.test(raw))
    return shaped(
      'That key was refused.',
      'Check you copied all of it, or make a new key, then try again.',
    )
  if (/could not be reached to try the key/.test(raw))
    return shaped(
      'The server couldn’t reach the provider to try that key.',
      'Check the server’s internet connection, then try again.',
    )
  if (/answered \d+, so the key was not kept/.test(raw))
    return shaped('The provider had trouble trying that key.', 'Wait a minute, then try again.')
  if (/not the shape of/.test(raw))
    return shaped(
      'That doesn’t look right for this field.',
      'Check you copied all of it, with nothing before or after.',
    )
  if (/not signed in/i.test(raw))
    return shaped(
      'You’re not signed in any more.',
      'Sign in with your passkey, then press the button again.',
    )
  if (/passkey|NotAllowedError|cancel/i.test(raw))
    return shaped('Your passkey wasn’t used.', 'Press the button again and use your passkey.')
  if (/did not answer within|could not be reached|timed out|no answer/i.test(raw))
    return shaped(
      'The server didn’t answer in time.',
      'Check the server is running, then try again.',
    )
  if (/knows of no node/.test(raw))
    return shaped(
      'This server has no node to run agents on.',
      'Install one with the server install, then come back.',
    )
  if (/no forge here can make a GitHub App/.test(raw))
    return shaped('This server can’t make a GitHub App.', 'Update the server, then try again.')
  if (/ran out|expired|no such sign-in|start again/i.test(raw))
    return shaped('The sign-in ran out.', 'Start it again: it waits ten minutes.')
  if (/cloudflare|tunnel|zone/i.test(raw))
    return shaped(
      'Cloudflare refused the tunnel.',
      'Check the token has both permissions below, and that the name is on its zone.',
    )
  if (/ended \(\S+\) before a token|ended \(\S+\) before it was signed in/.test(raw))
    return shaped(`${program} stopped before it signed in.`, 'Start again.')
  return { said: raw.endsWith('.') ? raw : `${raw}.`, fix: null, details: null }
}

/** The numbered steps of an app in the Apps step, from what the server said of it (`WizardApp`). */
export function appSteps(app) {
  if (app.id === 'slack')
    return app.url
      ? [
          {
            say: 'In your Slack app, turn on Event Subscriptions and paste this as the Request URL. Subscribe to the bot events app_mention and message.channels.',
            copy: app.url,
            open: app.links.apps,
          },
          {
            say: 'Under Basic Information, copy the Signing Secret and paste it here.',
            field: { name: 'hooks.slack', label: 'Signing secret' },
          },
          {
            say: 'Under OAuth & Permissions, copy the Bot User OAuth Token and paste it here.',
            field: { name: 'slack.bot', label: 'Bot token', placeholder: 'xoxb-…' },
          },
        ]
      : [
          {
            say: 'In your Slack app, turn on Socket Mode and make an app-level token with connections:write. Paste it here.',
            open: app.links.apps,
            field: { name: 'slack.app', label: 'App-level token', placeholder: 'xapp-…' },
          },
          {
            say: 'Under Event Subscriptions, subscribe to the bot events app_mention and message.channels.',
          },
          {
            say: 'Under OAuth & Permissions, copy the Bot User OAuth Token and paste it here.',
            field: { name: 'slack.bot', label: 'Bot token', placeholder: 'xoxb-…' },
          },
        ]
  if (app.id === 'linear')
    return [
      {
        say: 'Make Tade’s app in Linear. Its webhook comes with it.',
        open: app.links.make,
        openSays: 'Make the app in Linear ↗',
      },
      {
        say: 'Copy the app’s webhook signing secret and paste it here.',
        field: { name: 'hooks.linear', label: 'Webhook signing secret' },
      },
      {
        say: 'Copy its client ID and client secret and paste them here.',
        field: { name: 'linear.client_id', label: 'Client ID', plain: true },
        also: { name: 'linear.client_secret', label: 'Client secret' },
      },
      ...(app.links.install
        ? [
            {
              say: 'Install it in your workspace, once, as an admin.',
              open: app.links.install,
              openSays: 'Install in Linear ↗',
            },
          ]
        : []),
    ]
  if (app.id === 'sentry')
    return [
      {
        say: 'In Sentry, make an Internal Integration, and paste this as its Webhook URL.',
        copy: app.url,
        open: app.links.integrations,
      },
      {
        say: 'Give it Issue & Event: Read, and under Webhooks tick issue. Save.',
      },
      {
        say: 'Copy its Client Secret and paste it here.',
        field: { name: 'hooks.sentry', label: 'Client secret' },
      },
    ]
  if (app.id === 'notion')
    return [
      {
        say: 'In Notion, make an internal integration for your workspace, with Read content and Insert content.',
        open: app.links.integrations,
        openSays: 'Open Notion’s integrations ↗',
      },
      {
        say: 'Copy its Internal Integration Secret and paste it here. Then share the pages and databases Tade should know with it: ⋯ › Connections.',
        field: { name: 'notion.token', label: 'Integration secret', placeholder: 'ntn_…' },
      },
      ...(app.url
        ? [
            {
              say: 'Optional, so an edit is read at once: on its Webhooks tab, subscribe this address to page and data source events.',
              copy: app.url,
            },
            app.offered
              ? {
                  say: 'Notion sent this verification token. Paste it into Notion’s Verify box, and here.',
                  copy: app.offered,
                  field: { name: 'hooks.notion', label: 'Verification token' },
                }
              : {
                  say: 'Notion then sends this server a verification token: it appears here. Paste it into Notion’s Verify box, and here.',
                  field: { name: 'hooks.notion', label: 'Verification token' },
                },
          ]
        : []),
    ]
  if (app.id === 'jira')
    return [
      {
        say: 'Invite an account for Tade to Jira Cloud, given the projects it may read and comment in. Signed in as it, make an API token.',
        open: app.links.tokens,
        openSays: 'Make an API token ↗',
      },
      {
        say: 'Paste your Jira site and the account’s email here.',
        field: {
          name: 'jira.site',
          label: 'Site',
          placeholder: 'https://acme.atlassian.net',
          plain: true,
        },
        also: { name: 'jira.email', label: 'Account’s email', plain: true },
      },
      {
        say: 'Paste the account’s id (the end of its profile’s address, /jira/people/<id>) and its API token here.',
        field: { name: 'jira.account', label: 'Account id', plain: true },
        also: { name: 'jira.token', label: 'API token' },
      },
      {
        say: 'As a site admin, in Jira settings › System › WebHooks, make a webhook to this address, with a secret, for Comment created and Issue updated. Paste the secret here.',
        copy: app.url,
        field: { name: 'hooks.jira', label: 'Webhook secret' },
      },
      {
        say: 'Then mention the account in a comment to ask it something, or assign it an issue to give it the work.',
      },
    ]
  return []
}

/** A project's environment as one word on its row: what it waits on, or that it is ready. */
export const ENVIRONMENT_WORD = {
  none: 'no environment',
  proposed: 'proposed',
  unbuilt: 'applied, not built',
  building: 'building',
  failed: 'failed',
  ready: 'ready',
}

/**
 * A blueprint against the one applied, line by line: each line kept (` `),
 * taken out (`-`) or added (`+`), in order, by the longest run they share. No
 * applied one is every line added. Blueprints are tens of lines, so the whole
 * table is cheap.
 */
export function lineDiff(was, now) {
  const a = was === null || was === '' ? [] : was.replace(/\n$/, '').split('\n')
  const b = now.replace(/\n$/, '').split('\n')
  const same = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      same[i][j] = a[i] === b[j] ? same[i + 1][j + 1] + 1 : Math.max(same[i + 1][j], same[i][j + 1])
  const out = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ mark: ' ', line: a[i] })
      i++
      j++
    } else if (same[i + 1][j] >= same[i][j + 1]) out.push({ mark: '-', line: a[i++] })
    else out.push({ mark: '+', line: b[j++] })
  }
  while (i < a.length) out.push({ mark: '-', line: a[i++] })
  while (j < b.length) out.push({ mark: '+', line: b[j++] })
  return out
}

/** How much a step is needed, as its row says it. */
const NEED_SAID = { needed: 'Needed', recommended: 'Recommended', optional: 'Optional' }

/**
 * The checklist's rows, one a step, each in plain words: what it needs
 * (`need`), whether it is done (`state`: `done`, `todo`, `failed`, `locked`),
 * what is there (`said`), and what to do next (`next`). A step that failed
 * says why (`why`, `explain`'d, the server's words under Details) and offers
 * to try again; one that is locked says what it waits on and offers nothing
 * it cannot do. `act` is the row's one button: `open` its screen, or `retry`
 * the look.
 */
export function checklist(wizard) {
  return wizard.steps.map((step) => {
    const row = { id: step.id, title: step.title, need: NEED_SAID[step.need] ?? step.need }
    if (step.done)
      return {
        ...row,
        state: 'done',
        said: step.summary,
        next: null,
        why: null,
        act: { label: 'Change', does: 'open' },
      }
    if (step.failed) {
      const why = explain(step.failed)
      return {
        ...row,
        state: 'failed',
        said: why.said,
        next: why.fix,
        why,
        act: { label: 'Try again', does: 'retry' },
      }
    }
    if (step.locked)
      return {
        ...row,
        state: 'locked',
        said: step.summary,
        next: step.locked,
        why: null,
        act: null,
      }
    return {
      ...row,
      state: 'todo',
      said: step.summary,
      next: NEXT_SAID[step.id] ?? null,
      why: null,
      act: { label: 'Set up', does: 'open' },
    }
  })
}

/**
 * Setup's count on its sidebar row and its list's head: "2 of 6" until every
 * step is done, then nothing — a row that says only that all is well says
 * nothing a person needs.
 */
export function setupCount(wizard) {
  // Only numbers the server counted: an answer of another shape (a newer or
  // older server, a picture's world drawn mid-change) is no count, never
  // "undefined of undefined".
  const done = wizard?.done
  const of = wizard?.of
  if (!Number.isInteger(done) || !Number.isInteger(of) || done >= of) return ''
  return `${done} of ${of}`
}

/** A plain http address on this machine itself, which a node may link to without https. */
const LOOPBACK = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/

/**
 * How another machine is linked to this server as a node (`tade node link`):
 * the line to run there, where the code it prints is approved, and how it is
 * then run. A node links over https, except to a server on its own machine, so
 * a plain http address elsewhere says what to do first rather than handing
 * over a line `tade node link` refuses. `origin` is the address the page was
 * opened at.
 */
export function linkAnother(origin) {
  const at = String(origin ?? '').replace(/\/+$/, '')
  if (!/^https:\/\//.test(at) && !LOOPBACK.test(at))
    return {
      run: null,
      refused:
        'A node links over https, and this page was opened over plain http: give the server a name first (step 4), then link the node to that name.',
      steps: [],
    }
  return {
    run: `tade node link ${at}`,
    refused: null,
    steps: [
      'Run this on the machine that will be the node. Add `--name` and what to call it, or it is called node:',
      'It prints a code and where to approve it: approve it there with your passkey.',
      'Then run the node there: `tade node run`, or `tade node unit` to keep it running as a service.',
    ],
  }
}

/**
 * The checklist's heading and the line under it: ready, or what holds it
 * up — a node first, because nothing runs here until one is linked.
 */
export function checklistSaid(wizard) {
  const node = wizard.steps.find((one) => one.id === 'node')
  const models = wizard.steps.find((one) => one.id === 'models')
  if (wizard.done === wizard.of)
    return {
      title: 'Your server is ready',
      line: 'Everything is set up. Change anything here at any time.',
    }
  const count = `${wizard.done} of ${wizard.of} set up.`
  if (node && !node.done && wizard.node?.linked === 0)
    return {
      title: 'Setup',
      line: `${count} Nothing runs here until a node is linked: link one first.`,
    }
  if (models && !models.done)
    return { title: 'Setup', line: `${count} Your agents need a model first.` }
  return { title: 'Your server is ready', line: `${count} The rest is optional.` }
}
