import {
  ConfigSchema,
  namedBy,
  openedGroup,
  type Setting,
  settingReach,
  settingsOf,
  spokenAs,
} from '@tade/core'
import { describe, expect, it } from 'vitest'

// The audit of every `asked` row's words (`wordsFor`): an ordinary sentence
// names none of them, and each row's own phrasing names it.
//
// The sentences are the person's own kind, taken from what they said to the
// orchestrator over three months (2,747 `said` lines) and reworded so that
// none of theirs is copied here. Before this audit 44 of these 49 named at
// least one row, which is the orchestrator being allowed to change it: "which
// input field is broken" named the document an intake source fills, "how
// are the agents getting on?" what telemetry sends about agents, "I saw it
// before" the checks needed before a push, and "make the chat window wider"
// twenty-two of the window's own rows. A line added here that names a row is
// a row whose words need narrowing, never a line to take out.
const ORDINARY = [
  'how are the agents getting on?',
  'what is the refunds agent doing right now?',
  'start an agent on the refunds bug',
  'tell the lfs agent to also commit the sounds and the visual assets',
  'there are two staged files in vrolta that are not committed, can you check why?',
  'commit it and push both repositories',
  'push it when it is convenient',
  'queue that after the current agents are done',
  'schedule the work from the plan and keep it paused',
  'run a research agent on the market and write up the analysis',
  'read the research document and schedule what is not in the queue yet',
  'can you check the unresolved sentry errors and dispatch agents to fix them',
  'the full suite at the end is what takes the longest',
  'I saw it before on some tasks, why does this one not have it?',
  'make the chat window a little wider and less tall',
  'the settings page looks horrible, rework the toggles',
  'does it need a reload or is it picked up already?',
  'the search field should be more distinct',
  'which input field is broken on the login page?',
  'the body of that issue was empty',
  'the template for the landing page looks dated',
  'there are some uncommitted changes, clean it up',
  'close the finished agents in vrolta',
  'what is the current version of the game server?',
  'the disk is almost full again, find out what fills it',
  'my plan hit its limit, how long until it resets?',
  'add the new extensions to the readme',
  'the numbers on the spend page are cut off',
  'allow the agent to run that command',
  'deny that, it should not touch the database',
  'mute the music in the game menu',
  'the notifications overlap the buttons on the right',
  'rename the boss to something scarier',
  'make the brief shorter and keep only what matters',
  'fix the parallel test runs that time out',
  'what does the driver of the build pipeline do?',
  'show me the plans for the next phase',
  'the shortcuts sheet should list ctrl+k',
  'open the project and look at the documents in it',
  'what mode is the game running in on the server?',
  'the microphone icon in the game is too big',
  'keep it simple, and keep the old one around for now',
  'how much did we spend today?',
  'the workspace of the new designer looks cluttered',
  'add a fallback for when the network is down',
  'move the instructions panel to the left',
  'the personality of the boss should be grumpier',
  'the context menu is not working',
  'search the logs for that error',
  'watchers should be enabled per default',
  'the default chat bubbles look wrong',
  'reload the page and check the console',
  'the compaction of the orchestrator stops it working',
]

/**
 * Every `asked` row Settings and the orchestrator offer, with a second route,
 * accounts, prices, a project, an MCP server and an extension — the rows the
 * person opened to their own words on 2026-12-17 (`openedGroup`) among them.
 */
function askedRows(): Setting[] {
  const config = ConfigSchema.parse({
    workers: { routes: { default: {}, fast: { harness: 'durable' } } },
    accounts: { work: { harness: 'durable' }, company: { harness: 'durable' } },
    prices: { 'my-model': { input: 1, output: 2 } },
    projects: { app: { root: '/src/app', group: 'client' }, shop: { root: '/src/shop' } },
    groups: { client: { title: 'Client A', push: 'branch' } },
    mcp: { servers: { linear: { url: 'https://mcp.linear.app/mcp' } } },
  })
  // A server's, so the rows only a server draws are audited too.
  return [...settingsOf(config, [], {}, null, true), openedGroup(config, ['sentry'])]
    .flatMap((group) => group.settings)
    .filter((row) => settingReach(row.path).reach === 'asked')
}

describe('what names an asked setting', () => {
  const rows = askedRows()

  it('is never an ordinary sentence', () => {
    expect(rows.length).toBeGreaterThan(100)
    const named = ORDINARY.flatMap((line) =>
      rows.filter((row) => namedBy(row, [line]) !== null).map((row) => `${line} → ${row.path}`),
    )
    expect(named).toEqual([])
  })

  it('is what a refusal asks them to say back, for every row', () => {
    const unnamed = rows
      .filter((row) => namedBy(row, [`yes, change ${spokenAs(row)}`]) === null)
      .map((row) => row.path)
    expect(unnamed).toEqual([])
  })

  it('names an intake source’s document only by the document it fills, never by input or body', () => {
    // The finding this audit came from.
    for (const source of ['github', 'linear']) {
      const row = rows.find((one) => one.path === `surfaces.intake.sources.${source}.document`)
      if (!row) throw new Error(`no document row for ${source}`)
      expect(namedBy(row, ['the input is wrong'])).toBeNull()
      expect(namedBy(row, ['put the body somewhere else'])).toBeNull()
      expect(namedBy(row, ['make report the document it fills'])).not.toBeNull()
      expect(namedBy(row, ['set the intake document to report'])).not.toBeNull()
    }
  })

  it('names a key by the key or the shortcut, never by what it does', () => {
    const reload = rows.find((one) => one.path === 'surfaces.window.keys.reload')
    if (!reload) throw new Error('no reload key row')
    expect(namedBy(reload, ['reload tade'])).toBeNull()
    expect(namedBy(reload, ['make the reload key ctrl+r'])).not.toBeNull()
    expect(namedBy(reload, ['change the shortcut for reload'])).not.toBeNull()
  })
})
