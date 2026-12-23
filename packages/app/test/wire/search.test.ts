import { accessSync, chmodSync, constants, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigSchema, documentsDir, type TaskId } from '@tade/core'
import { ExtensionHost, type MeantRequest } from '@tade/extensions-core'
import type { PendingApproval } from '@tade/workbench/workers'
import { describe, expect, it } from 'vitest'
import { stringify } from 'yaml'
import { asPaste } from '../../src/input.ts'
import {
  type FakeTerminal,
  type Repo,
  screenOf,
  until,
  type Wired,
  windowUnderTest,
} from './harness.ts'

// Letters matched against what Tade already has, what is looked for inside
// files, and what happens when the letters match nothing.

describe('the window, finding things', () => {
  let terminal: FakeTerminal
  let repo: Repo
  let home: string
  let client: Wired['client']
  const { start, click, find } = windowUnderTest((wired) => {
    terminal = wired.terminal
    repo = wired.repo
    home = wired.home
    client = wired.client
  })

  it('searches with ctrl+k, finding agents and files, and opens a file to read', async () => {
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.written = ''
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    for (const char of 'sear') terminal.press(char)
    await until('the search agent', () => terminal.written.includes('in app'))

    // A file in the repository, by part of its name, opened where it is read.
    terminal.press('\x15')
    for (const char of 'readme') terminal.press(char)
    // Its mark as well as its name: the sidebar lists README.md too.
    await until('the file', () => terminal.written.includes('□ README.md'))
    terminal.written = ''
    terminal.press('\r')
    await until('the viewer', () => terminal.written.includes('Open in editor'))
    await until('what the file says', () => terminal.written.includes('fixture'))
  })

  it('opens an agent’s card from its row, and allows only at the card', async () => {
    const decided = waitingAgent()
    terminal.columns = 120
    await start()
    const shown = () => screenOf(terminal.written).slice(0, terminal.rows).join('\n')
    await until('its card', () => shown().includes('Allow once'))
    // Its ACTIONS tab over the card, which is where the row has to bring it back from.
    const tab = find('actions')
    click(tab.col, tab.row)
    await until('the card covered', () => !shown().includes('Allow once'))
    terminal.press('a')
    await until('why not', () => terminal.written.includes('the ACTIONS tab covers'))
    expect(decided).toEqual([])

    terminal.press('\x0b')
    await until('search', () => shown().includes('Search'))
    for (const char of 'rm -rf') terminal.press(char)
    await until('its row', () => shown().includes('Allow or deny: rm -rf dist'))
    terminal.press('\r')
    await until('the card in front', () => shown().includes('Allow once'))
    expect(decided).toEqual([])
    terminal.press('a')
    await until('allowed at the card', () => decided.length > 0)
    expect(decided).toEqual([{ allow: true }])
  })

  it('finds a document by its file name past any folder of frames, and enter opens the document', async () => {
    const dir = documentsDir(home, 'app')
    // More files than the search ever listed for a project, sorted ahead of it.
    mkdirSync(join(dir, 'a-frames'), { recursive: true })
    for (let n = 0; n < 2_100; n++) writeFileSync(join(dir, 'a-frames', `${n}.jpg`), '')
    // Its task long gone: nothing but the folder says whose it was.
    mkdirSync(join(dir, 'city-market-research'), { recursive: true })
    writeFileSync(join(dir, 'city-market-research', 'CITY-MARKET.md'), '# What the market said\n')
    // An agent that speaks of it, found by what it was asked: that row must not be the one enter takes.
    repo.addTask('speaks-of-it', { project: 'app', intent: 'read CITY-MARKET.md and act on it' })

    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    for (const char of 'CITY-MARKET.md') terminal.press(char)
    await until('the document', () => terminal.written.includes('city-market-research'))
    terminal.written = ''
    terminal.press('\r')
    await until('the viewer', () => terminal.written.includes('Open in editor'))
    await until('what it says', () => terminal.written.includes('What the market said'))
  })

  it('finds a document the journal has that no folder listed', async () => {
    const elsewhere = join(home, 'kept-elsewhere')
    mkdirSync(elsewhere, { recursive: true })
    writeFileSync(join(elsewhere, 'MOVED-AWAY.md'), '# Kept somewhere else\n')
    await client.log.append({
      type: 'task_done',
      urgency: 'notable',
      task: 'app/moved-it',
      detail: { by: 'agent', summary: 'wrote it', produces: join(elsewhere, 'MOVED-AWAY.md') },
    })
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    for (const char of 'MOVED-AWAY') terminal.press(char)
    await until('the document', () => terminal.written.includes('¶ MOVED-AWAY.md'))
    terminal.press('\r')
    await until('what it says', () => terminal.written.includes('Kept somewhere else'))
  })

  it('says the journal did not answer, and still finds the document', async () => {
    const dir = documentsDir(home, 'app')
    mkdirSync(join(dir, 'city-market-research'), { recursive: true })
    writeFileSync(join(dir, 'city-market-research', 'CITY-MARKET.md'), '# What the market said\n')
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    // After opening, which reads these lines to clean up what it may.
    const read = client.log.read.bind(client.log)
    client.log.read = (filter) =>
      filter?.types?.includes('document_moved') ? new Promise(() => {}) : read(filter)
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    for (const char of 'CITY-MARKET') terminal.press(char)
    await until('the document', () => terminal.written.includes('¶ CITY-MARKET.md'), 8_000)
    terminal.press('\x1b')
    await until(
      'the journal said to have given no answer',
      () => terminal.written.includes('no answer in 5s'),
      2_000,
    )
  }, 15_000)

  it('asks what a sentence means when the letters find nothing, and shows what comes back', async () => {
    const asked: { said: string; choices: string[] }[] = []
    const extensions = await ExtensionHost.load({
      builtin: [
        {
          name: 'reader',
          title: 'Reader',
          description: 'Reads a sentence.',
          meant: async (_ctx, request) => {
            asked.push({ said: request.said, choices: request.choices.map((one) => one.id) })
            // Only ever something already in front of them.
            return request.choices
              .filter((one) => one.label.toLowerCase().includes('refunds'))
              .slice(0, 1)
              .map((one) => one.id)
          },
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
    await start({ extensions })
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    terminal.written = ''
    // A sentence, not the start of a name: almost none of its letters are in
    // anything the window has, so matching finds nothing.
    for (const char of 'stop whoever is on the refunds thing') terminal.press(char)
    await until('nothing matching', () => terminal.written.includes('Nothing matches'))

    await until('what it might mean', () => terminal.written.includes('MIGHT MEAN (1)'))
    // The same entry the window always had, under a heading of its own: its
    // own mark, where it is, and nothing lit — because nothing matched.
    await until('the thing it meant', () => terminal.written.includes('○ refunds  in app'))
    // It is asked about what they typed, and only about what is already there.
    expect(asked[0]?.said).toBe('stop whoever is on the refunds thing')
    expect(asked[0]?.choices.length).toBeGreaterThan(0)
    expect(asked[0]?.choices.every((id) => id.includes(':'))).toBe(true)
  })

  it('looks inside files for what you type', async () => {
    writeFileSync(join(repo.root, 'ledger.ts'), 'export const refundTwice = false\n')
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    for (const char of '#refundtwice') terminal.press(char)
    // Case does not matter, and the line is said with the file.
    await until('the line inside the file', () => terminal.written.includes('ledger.ts:1'))
  })

  it('finds what an agent said, never a command’s output, and reads it in place', async () => {
    // The thread agents' records are read on, answering as the real one does (`work.ts`): what
    // `refunds` said, and the event with what came either side of it.
    const asked: string[] = []
    const work = {
      ask: async (job: { kind: string; words?: readonly string[] }) => {
        asked.push(job.kind)
        // Its lane is listed again for the second look, and no longer once that is asked.
        asking = asked.length === 1
        if (job.kind === 'said') {
          expect(job.words).toEqual(['lighthouse'])
          // The first look reads only some of the record into the index, and says so: search
          // looks again for the same words, and that look finds what was said.
          const first = asked.filter((one) => one === 'said').length === 1
          return JSON.stringify({
            found: first
              ? []
              : [
                  {
                    task: 'app/refunds',
                    n: 8193,
                    at: '2026-12-15T10:20:00.000Z',
                    kind: 'reply',
                    tool: null,
                    said: 'The lighthouse keeps the refund idempotent.',
                  },
                ],
            unread: [],
            behind: first ? ['app/refunds'] : [],
          })
        }
        const text = (words: string) => ({ words, more: 0, text: 0 })
        return JSON.stringify({
          events: [
            {
              n: 8192,
              at: null,
              taken: 0,
              kind: 'sent',
              text: text('why twice?'),
              images: [],
              pictures: [],
            },
            {
              n: 8193,
              at: null,
              taken: 0,
              kind: 'reply',
              message: null,
              part: null,
              text: text('The lighthouse keeps the refund idempotent.'),
            },
          ],
          at: 1,
        })
      },
    }
    // The agent's lane, as the registry keeps one: only `said.ts` is handed it.
    const lanes = client.lanes.bind(client)
    const agent = {
      id: 'app/refunds/agent',
      task: 'app/refunds',
      kind: 'agent',
      spec: { cwd: repo.root, command: 'true', args: [] },
      pid: null,
      startedAt: 1,
      title: 'refunds',
      alive: false,
      exitCode: 0,
      lastOutputAt: null,
    }
    let asking = false
    // Handed to the said reading alone, by who asks: the window's status beat reads lanes too,
    // and an ended agent lane it saw would read `failed` and open its agent — its size
    // picker over the search box — whenever a beat lands between `asking` and the ask.
    const bySaid = () => new Error().stack?.includes('wire/said.ts') === true
    client.lanes = ((task?: string) =>
      asking && bySaid() ? [...lanes(task), agent] : lanes(task)) as typeof client.lanes
    client.agentWork = async (task: string) =>
      ({ harness: 'durable', task, cwd: repo.root, options: {}, everyMs: 500, can: {} }) as never
    await start({ work: work as never })
    await until('the first frame', () => terminal.written.includes('refunds'))
    const shown = () => screenOf(terminal.written).slice(0, terminal.rows).join('\n')
    terminal.press('\x0b')
    await until('search', () => shown().includes('Search'))
    asking = true
    for (const char of '#lighthouse') terminal.press(char)
    await until('what it said', () => shown().includes('AGENTS SAID'))
    expect(shown()).toContain('keeps the refund idempotent')
    terminal.press('\r')
    await until('read in place', () => shown().includes('Go to the agent'))
    await until('with what came before it', () => shown().includes('why twice?'))
    expect(asked).toEqual(['said', 'said', 'around'])
  })

  it('looks in a shared checkout once, however many agents work in it', async () => {
    // Two agents beside the project in its own checkout, so the project and
    // each of them name one folder: three places that are one. Written rather
    // than `addTask`ed, which gives a task a worktree of its own.
    for (const name of ['billing', 'payouts']) {
      const dir = join(home, 'projects', 'app', 'tasks', name)
      mkdirSync(dir, { recursive: true })
      writeFileSync(
        join(dir, 'task.yaml'),
        stringify({
          id: `app/${name}`,
          project: 'app',
          intent_spoken: `do ${name}`,
          created: '2026-09-11T09:14:22Z',
          workspace: 'checkout',
          parked: false,
        }),
      )
    }
    writeFileSync(join(repo.root, 'ledger.ts'), 'export const refundTwice = false\n')
    await start()
    await until('the agents sharing it', () => terminal.written.includes('payouts'))
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    const screen = () => screenOf(terminal.written).join('\n')

    for (const char of 'ledger') terminal.press(char)
    await until('the file', () => terminal.written.includes('□ ledger.ts'))
    // One row, under the project's own name rather than an agent's.
    expect(/(?<!IN) FILES \((\d+)\)/.exec(screen())?.[1]).toBe('1')
    expect(screen()).toContain('□ ledger.ts  app')

    terminal.press('\x15')
    for (const char of '#refundtwice') terminal.press(char)
    await until('the line inside the file', () => terminal.written.includes('ledger.ts:1'))
    expect(/IN FILES \((\d+)\)/.exec(screen())?.[1]).toBe('1')
  })

  /** An agent waiting on an approval, and what was decided about it. */
  function waitingAgent(): unknown[] {
    const pending: PendingApproval[] = [
      {
        run: 'run-1' as PendingApproval['run'],
        task: 'app/refunds' as TaskId,
        requestId: 'req-1',
        tool: 'bash',
        summary: 'rm -rf dist',
        tier: 'hard',
        rule: 'ask before deleting',
        reason: 'it deletes',
        at: 1,
      },
    ]
    client.pendingApprovals = ((task?: string) =>
      pending.filter(
        (one) => task === undefined || one.task === task,
      )) as typeof client.pendingApprovals
    const decided: unknown[] = []
    client.decideApproval = (async (_run, _request, decision) => {
      decided.push(decision)
    }) as typeof client.decideApproval
    return decided
  }
})

describe('the window, asking what is happening', () => {
  let terminal: FakeTerminal
  let repo: Repo
  let home: string
  const { start } = windowUnderTest((wired) => {
    terminal = wired.terminal
    repo = wired.repo
    home = wired.home
  })

  /** An extension that keeps what it was asked, and answers with whatever `say` picks. */
  async function reader(
    asked: MeantRequest[],
    say: (request: MeantRequest) => Promise<readonly string[]> | readonly string[],
  ) {
    return await ExtensionHost.load({
      builtin: [
        {
          name: 'reader',
          title: 'Reader',
          description: 'Reads a sentence.',
          meant: async (_ctx, request) => {
            asked.push(request)
            return await say(request)
          },
        },
      ],
      config: { extensions: {}, projects: { app: { root: repo.root } } },
      home,
    })
  }

  /** Open search and type a sentence into it. */
  async function type(said: string): Promise<void> {
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    terminal.written = ''
    for (const char of said) terminal.press(char)
  }

  it('finds an agent by what it was asked for, and asks anyway', async () => {
    const asked: MeantRequest[] = []
    const extensions = await reader(asked, (request) =>
      request.choices
        .filter((one) => one.label.startsWith('Show the changes'))
        .map((one) => one.id),
    )
    await start({ extensions })
    // `search` is asked for "search is slow above ten thousand rows", so the
    // letters do find it — through what is happening, which is the half that
    // did not exist. Weakly, though: they could have meant something else by
    // it, so the question is still worth putting.
    await type('search is slow')
    await until('the agent it is about', () => terminal.written.includes('AGENTS'))
    expect(terminal.written).not.toContain('Nothing matches')
    await until('what it might mean', () => terminal.written.includes('MIGHT MEAN'))

    const choices = asked[0]?.choices ?? []
    // What it was asked with is what is happening, not only a list of names:
    // what each agent was asked for, in the words it was asked in.
    expect(choices.find((one) => one.label === 'refunds')?.about).toContain(
      'refunds double-charge on retries',
    )
    // Everything offered is something the window already had.
    expect(choices.every((one) => one.id.includes(':'))).toBe(true)
  })

  it('offers only names where somebody has said what is happening may not leave', async () => {
    const asked: MeantRequest[] = []
    const extensions = await reader(asked, () => [])
    await start({
      extensions,
      config: ConfigSchema.parse({
        projects: { app: { root: repo.root } },
        surfaces: { search: { context: false } },
      }),
    })
    await type('the agent on the double charge')
    await until('the question', () => asked.length > 0)
    expect(asked[0]?.choices.length).toBeGreaterThan(0)
    expect(asked[0]?.choices.some((one) => one.about !== undefined)).toBe(false)
    // And the letters still read all of it, because matching here sends nothing.
    terminal.written = ''
    terminal.press('\x15')
    for (const char of 'double-charge') terminal.press(char)
    await until('the agent it is about', () => terminal.written.includes('refunds'))
  })

  it('drops an answer that arrives after the box has changed', async () => {
    const asked: MeantRequest[] = []
    let release: () => void = () => {}
    // The first question waits to be let go and then answers with something;
    // every question after it answers with nothing. So a MIGHT MEAN row can
    // only ever be the first answer, arriving about a box that is gone.
    const extensions = await reader(asked, async (request) => {
      if (asked.length > 1) return []
      await new Promise<void>((resolve) => {
        release = resolve
      })
      return request.choices.filter((one) => one.label === 'refunds').map((one) => one.id)
    })
    await start({ extensions })
    await type('the agent on the double charge')
    await until('the question', () => asked.length > 0)
    for (const char of ' please') terminal.press(char)
    await until('the question about what is there now', () => asked.length > 1)
    release()
    // The box still holds what they went on typing, and the answer to what
    // they had typed before is nowhere.
    await until('what they went on typing', () => terminal.written.includes('double charge please'))
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(terminal.written).not.toContain('MIGHT MEAN')
  })

  it('shows nothing for an id nobody was offered', async () => {
    const asked: MeantRequest[] = []
    const extensions = await reader(asked, () => ['task:app/invented', 'run:nothing-like-this'])
    await start({ extensions })
    await type('the agent on the double charge')
    await until('the question', () => asked.length > 0)
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(terminal.written).not.toContain('MIGHT MEAN')
    expect(terminal.written).not.toContain('invented')
  })
})

describe('the window, opening a path somebody pasted', () => {
  let terminal: FakeTerminal
  let repo: Repo
  let home: string
  const { start, opened } = windowUnderTest((wired) => {
    terminal = wired.terminal
    repo = wired.repo
    home = wired.home
  })

  /**
   * A document an agent wrote in its own task folder under Tade's home — the
   * place a task's `produces` goes, which is in no project and in no worktree
   * and which search has therefore never heard of.
   */
  function outside(name = 'research.md', text = '# Remote cloud\n\nA control room.\n'): string {
    const dir = join(home, 'projects', 'app', 'tasks', 'refunds')
    mkdirSync(dir, { recursive: true })
    const path = join(dir, name)
    writeFileSync(path, text)
    return path
  }

  /** Open search and paste a path into it, the way a terminal delivers one. */
  async function paste(text: string): Promise<void> {
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    terminal.written = ''
    terminal.press(asPaste(text))
  }

  /**
   * The row the path made, off the rebuilt screen — because the whole screen
   * holds the checkout's own path, which lives under `/var/folders`, and
   * "somewhere on screen it says folder" is a test that passes for the wrong
   * reason.
   *
   * From the bottom, as `Wired.find` reads one: the box you typed the path
   * into holds the end of it too, and it is the row *under* that one that
   * says anything about the file.
   */
  function row(what: string): string {
    const lines = screenOf(terminal.written)
    for (let at = lines.length - 1; at >= 0; at--) {
      const line = lines[at] ?? ''
      if (line.includes(what)) return line
    }
    return ''
  }

  it('reads a file no project indexes, in the viewer, at the line asked for', async () => {
    const path = outside()
    await start()
    await paste(`${path}:3`)
    await until('the path row', () => terminal.written.includes('THIS PATH'))
    await until('its name and where it is', () => terminal.written.includes('research.md'))
    await until('the line it goes to', () => terminal.written.includes('line 3'))
    terminal.written = ''
    terminal.press('\r')
    // The same viewer every other file opens in, with the same way out of it.
    await until('the viewer', () => terminal.written.includes('Open in editor'))
    await until('what the file says', () => terminal.written.includes('A control room'))
  })

  it('opens it in the editor from that same panel', async () => {
    const path = outside()
    await start()
    await paste(path)
    await until('the path row', () => terminal.written.includes('THIS PATH'))
    terminal.press('\r')
    await until('the viewer', () => terminal.written.includes('Open in editor'))
    opened.length = 0
    // The viewer's own way out, which is the one the button names.
    terminal.press('e')
    await until('the editor', () => opened.length > 0)
    expect(opened[0]?.args.some((arg) => arg.includes('research.md'))).toBe(true)
  })

  it("never calls it the project's: no diff, no base, nothing of git", async () => {
    const path = outside()
    await start()
    await paste(path)
    await until('the path row', () => terminal.written.includes('THIS PATH'))
    terminal.press('\r')
    await until('the viewer', () => terminal.written.includes('Open in editor'))
    terminal.written = ''
    // ctrl+d is what asks git about the file that is open. A file outside
    // every checkout is one no checkout can be asked about, so nothing is
    // claimed about it: never a count, and never `no changes`, which is the
    // answer "git looked and this matches its base".
    terminal.press('\x04')
    await until('the source, which the chip turns on', () =>
      terminal.written.includes('A control room.'),
    )
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(terminal.written).not.toContain('no changes')
    expect(terminal.written).not.toContain('+0')
    expect(terminal.written).not.toContain('−0')
  })

  it('says a path that is not there, one that is a folder, and one it may not read', async () => {
    const dir = join(home, 'projects', 'app', 'tasks', 'refunds')
    mkdirSync(dir, { recursive: true })
    const secret = join(dir, 'secret.md')
    writeFileSync(secret, 'a key\n')
    chmodSync(secret, 0o000)
    // Root reads it whatever its mode says, and that is the machine's answer
    // rather than this feature's: the other two cases hold everywhere.
    let denied = true
    try {
      accessSync(secret, constants.R_OK)
      denied = false
    } catch {
      denied = true
    }
    await start()

    await paste(join(dir, 'nothing-here.md'))
    await until('it is not there', () => row('nothing-here.md').includes('not there'))

    terminal.press('\x15')
    terminal.written = ''
    terminal.press(asPaste(dir))
    // A folder wears the mark the FILES tree gives one, and says so in words.
    await until('a folder', () => row('▸ refunds').includes('folder'))

    if (denied) {
      terminal.press('\x15')
      terminal.written = ''
      terminal.press(asPaste(secret))
      await until('what it may not read', () => row('secret.md').includes('cannot read'))
      // And nothing was read to find that out: the row says what it is, and
      // what is in it is still only on disk.
      expect(terminal.written).not.toContain('a key')
    }
    chmodSync(secret, 0o600)
  })

  it('takes a pasted path with a space in it', async () => {
    const dir = join(home, 'projects', 'app', 'tasks', 'refunds', 'My Notes')
    mkdirSync(dir, { recursive: true })
    const path = join(dir, 'a note.md')
    writeFileSync(path, 'written by hand\n')
    await start()
    await paste(`'${path}'`)
    await until('the path row', () => terminal.written.includes('a note.md'))
    terminal.press('\r')
    await until('what the file says', () => terminal.written.includes('written by hand'))
  })

  it('expands ~ against your own home, through the window', async () => {
    outside('plan.md', '# The plan\n\nwritten under home\n')
    const was = process.env.HOME
    // The one place the window reads where home is, so this is what `~` means
    // to it. Put back whatever it was, whether this passes or not.
    process.env.HOME = home
    try {
      await start()
      await paste(`~/projects/app/tasks/refunds/plan.md`)
      await until('the path row', () => terminal.written.includes('THIS PATH'))
      terminal.press('\r')
      await until('what the file says', () => terminal.written.includes('written under home'))
    } finally {
      if (was === undefined) delete process.env.HOME
      else process.env.HOME = was
    }
  })

  it('opens one with no project open at all', async () => {
    const path = outside('plan.md', '# The plan\n\nnothing is open\n')
    await start({ config: ConfigSchema.parse({ projects: {} }) })
    await until('the window', () => terminal.written.includes('T A D E'))
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    terminal.written = ''
    terminal.press(asPaste(path))
    await until('the path row', () => terminal.written.includes('THIS PATH'))
    terminal.press('\r')
    // Nothing here is a project's, so there is no checkout to resolve against
    // and none is wanted: the path is already where the file is.
    await until('what the file says', () => terminal.written.includes('nothing is open'))
  })

  it('leaves ordinary search alone, and never looks inside a project for a path', async () => {
    writeFileSync(join(repo.root, 'ledger.ts'), 'export const refundTwice = false\n')
    await start()
    await paste('/nowhere/at/all.md')
    await until('the path row', () => terminal.written.includes('THIS PATH'))
    // A path is not text to look for inside files: nothing is grepped for it.
    // Past `GREP_AFTER_MS`, so this is "it never started" and not "not yet".
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(terminal.written).not.toContain('looking in files')
    terminal.press('\x15')
    terminal.written = ''
    for (const char of '#refundtwice') terminal.press(char)
    await until('the line inside the file', () => terminal.written.includes('ledger.ts:1'))
    expect(terminal.written).not.toContain('THIS PATH')
  })
})

describe('the window, finding the documents tasks produced', () => {
  let terminal: FakeTerminal
  let home: string
  let client: Wired['client']
  const { start, opened } = windowUnderTest((wired) => {
    terminal = wired.terminal
    home = wired.home
    client = wired.client
  })

  /** Search, with `what` typed and its row on screen, and enter pressed on it. */
  async function choose(what: string): Promise<void> {
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    for (const char of what) terminal.press(char)
    await until('its row', () => row(what).includes('app'))
    terminal.written = ''
    terminal.press('\r')
  }

  /** The command that opens a file with the machine's own app, here. */
  const itsApp = (path: string) =>
    process.platform === 'darwin'
      ? { command: 'open', args: [path] }
      : { command: 'xdg-open', args: [path] }

  /** A document in the project's documents folder in Tade's home, in its task's folder. */
  function produced(task: string, name: string, text: string): string {
    const dir = join(home, 'projects', 'app', 'documents', task)
    mkdirSync(dir, { recursive: true })
    const path = join(dir, name)
    writeFileSync(path, text)
    return path
  }

  /** The row that says `what`, from the bottom, off the rebuilt screen. */
  function row(what: string): string {
    const lines = screenOf(terminal.written)
    for (let at = lines.length - 1; at >= 0; at--) {
      const line = lines[at] ?? ''
      if (line.includes(what)) return line
    }
    return ''
  }

  it('finds one by its file, says whether it waits on you, and opens it to read', async () => {
    const path = produced('research-roleplay', 'ROLEPLAY-SYSTEMS.md', '# Roleplay\n\nAn economy.\n')
    await client.log.append({
      type: 'document_ready',
      task: 'app/research-roleplay',
      detail: { produces: path, bytes: 24 },
    })
    // One whose task never was, and which nobody was asked about.
    produced('gone-task', 'brief.md', '# Brief\n')
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    for (const char of 'ROLEPLAY-SYSTEMS') terminal.press(char)
    await until('the documents heading', () => terminal.written.includes('DOCUMENTS'))
    await until('its row', () => row('ROLEPLAY-SYSTEMS.md').includes('waiting on you'))
    expect(row('ROLEPLAY-SYSTEMS.md')).toContain('research-roleplay · app')
    terminal.written = ''
    terminal.press('\r')
    await until('the viewer', () => terminal.written.includes('Open in editor'))
    await until('what it says', () => terminal.written.includes('An economy'))
  })

  it('hands a picture and a film to their app, and shuts the box behind them', async () => {
    const picture = produced('shots', 'rooms-sheet.jpg', '\xff\xd8\0\x10')
    const film = produced('shots', 'chase-take.mp4', '\0\0\0\x20ftypisom')
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    await choose('rooms-sheet')
    await until('the opener it would have run', () => opened.length === 1)
    expect(opened[0]).toEqual(itsApp(picture))
    await until('what it said', () =>
      terminal.written.includes('opened rooms-sheet.jpg in its app'),
    )
    expect(terminal.written).not.toContain('Binary,')

    await choose('chase-take')
    await until('the opener it would have run', () => opened.length === 2)
    expect(opened[1]).toEqual(itsApp(film))
  })

  it('hands a sound and a PDF to their app too', async () => {
    const sound = produced('takes', 'door-creak.wav', 'RIFF\0\0\0\0WAVEfmt ')
    const pdf = produced('takes', 'sponsor-deck.pdf', '%PDF-1.4\n1 0 obj\n')
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    await choose('door-creak')
    await until('the opener it would have run', () => opened.length === 1)
    expect(opened[0]).toEqual(itsApp(sound))

    await choose('sponsor-deck')
    await until('the opener it would have run', () => opened.length === 2)
    expect(opened[1]).toEqual(itsApp(pdf))
    expect(terminal.written).not.toContain('1 0 obj')
  })

  it('keeps the viewer for a picture its app could not be started for, and says why', async () => {
    produced('shots', 'rooms-sheet.jpg', '\xff\xd8\0\x10')
    // Wide enough for the reason and the buttons on one row: a row with no room
    // drops its right-hand group, and `e` is still the editor there.
    terminal.columns = 120
    await start({
      open: async () => {
        throw new Error('xdg-open is not installed, or not on PATH')
      },
    })
    await until('the first frame', () => terminal.written.includes('refunds'))
    await choose('rooms-sheet')
    await until('why', () => terminal.written.includes('xdg-open is not installed'))
    await until('the viewer', () => terminal.written.includes('Open in editor'))
    expect(screenOf(terminal.written).join('\n')).toContain('Binary,')
  })

  it('finds one by its task’s name, whose task is gone', async () => {
    produced('gone-task', 'brief.md', '# Brief\n')
    await start()
    await until('the first frame', () => terminal.written.includes('refunds'))
    terminal.press('\x0b')
    await until('search', () => terminal.written.includes('Search'))
    for (const char of 'gone-task') terminal.press(char)
    await until('its row', () => row('brief.md').includes('gone-task · app'))
  })
})
