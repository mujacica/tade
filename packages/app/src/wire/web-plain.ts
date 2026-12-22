import { homedir } from 'node:os'
import { dirname } from 'node:path'
import {
  GROUPS,
  HARNESS_CHOICES,
  previewPublish,
  readDraft,
  readPersonas,
  readPublished,
  readTemplates,
  type SettingChange,
  workspaceFor,
} from '@tade/core'
import {
  BUDGET,
  evaluationsFor,
  inTime,
  intakeRow,
  type PlainName,
  type PlainPage,
  type PlainWanted,
  plainNone,
  plainOut,
  runRow,
  type SnapshotInput,
  sourceRow,
  type WebPlain,
  type WebRestarting,
} from '@tade/web'
import { type ChatSessions, chatCwd, chatSessions, chatsFrom, documentsOf } from '@tade/workbench'
import { BUMP_GROUP } from '../bump-history.ts'
import { projects } from '../model.ts'
import { expand, listFolders, readRecents, recentProjects } from '../projects.ts'
import { scheduleViews } from '../queue.ts'
import { wasHushed } from '../schedules-view.ts'
import { startSizes } from '../start-size-route.ts'
import { readBumps } from './bump-history.ts'
import { tilde, type Wiring } from './context.ts'
import { evaluationsNow } from './evaluations.ts'
import { scheduleModel, sizesForSchedule } from './schedule-size.ts'
import type { Settings } from './settings.ts'
import { type AgentFolder, agentBranches } from './web-agent-branch.ts'
import { type PlainDoors, plainActing } from './web-plain-acts.ts'
import { notesPage } from './web-plain-notes.ts'
import { actionsPart, finishedPage, proposalsPage, skillsPage } from './web-plain-presses.ts'
import {
  chatsPage,
  evaluationsPage,
  foldersPage,
  foldersRev,
  intakePage,
  startPage,
} from './web-plain-rest.ts'
import { settingRev, settingsAt, settingsPage } from './web-plain-settings.ts'
import { publishAt, publishPage, type TemplateShown, templatesPage } from './web-plain-templates.ts'
import {
  extensionsPage,
  offeredBy,
  switchAt,
  type ToolsShown,
  turnOnPage,
} from './web-plain-tools.ts'
import { type UpdatesShown, updatesPage } from './web-plain-updates.ts'
import { usageNow, usagePage } from './web-plain-usage.ts'
import { publishWhole, type Whole } from './web-plain-whole.ts'
import { branchesPage, queuedPage, schedulesPage, searchPage } from './web-plain-work.ts'
import { branchesOf, searched, type WorkDoors } from './web-plain-work-acts.ts'
import {
  actionsHere,
  finishedHere,
  proposalsHere,
  proposedSkills,
  troubleOf,
} from './web-presses.ts'
import { withProposalSizes } from './web-size-field.ts'

// The plain screens of a page, read out of what the window already holds, and
// the presses on them. Each page is one function of plain values (`web-plain-*`);
// what is here is where those values come from, and that nothing leaves without
// the keys taken out (`plainOut`).
//
// **A look that failed says so**: what could not be read is `trouble`, never a
// page with nothing on it.

/** How long a harness is given to say which chats it keeps. */
const LOOK_MS = 10_000
/** How many folders of one folder are read for a page. */
const FOLDERS_MOST = 500

/** What a window adds, past what every Tade holds. Absent, the press says why not. */
export interface PlainFace {
  /** The window's own reload door, shared with the restart route (`web-restart.ts`). */
  reload?: WebRestarting
  updates?: {
    shown(): UpdatesShown
    look(): Promise<void>
    check(): Promise<string>
    run(what: string): Promise<string>
  }
  tools?: {
    shown(): Promise<ToolsShown>
    /**
     * Absent where this Tade has no door for turning one off: the press is
     * not drawn (`offeredBy`), and a crafted call is refused in words.
     */
    turnOff?(kind: 'extension' | 'server', name: string, by: string): Promise<string>
    /** All of one, or null where there is none by that name. Absent where none is shown. */
    whole?(kind: 'extension' | 'server', name: string): Promise<Whole | null>
    /** Writes before it waits for anything. Absent where turning one on is not offered. */
    turnOn?(kind: 'extension' | 'server', name: string, by: string): Promise<string>
    /** Which kinds the switch doors carry. Absent, both are offered. */
    switches?: readonly ('extension' | 'server')[]
    /** Why the switches are disabled, or the empty string where they can be pressed. */
    switchOff?: string
    /**
     * Begin a server's browser sign-in, and say what the press answers: a
     * door at the machine opens the person's browser and answers as soon as
     * it is begun; a server's own door answers the address their browser is
     * sent to. The sign-in finishes when the browser comes back, not while
     * this waits. Absent where this Tade has no door for one.
     */
    connect?(name: string): Promise<string>
  }
  showChat?(id: string): Promise<void>
  /** Run a schedule or a watch now. */
  runNow?(id: string): Promise<string>
}

export interface PlainOf {
  settings: Pick<Settings, 'reachable' | 'write' | 'changed' | 'history'>
  known(): readonly string[]
  /** The requests, their sources and the runs, as the window holds them. */
  factory(): Pick<SnapshotInput, 'intake' | 'sources' | 'runs'>
  face(): PlainFace
  agent: PlainDoors['agent']
  openAt: PlainDoors['openAt']
  projectRev: PlainDoors['projectRev']
  closes(name: string): boolean
}

export function plainWired(
  wire: Wiring,
  of: PlainOf,
): { plain: WebPlain; acting: ReturnType<typeof plainActing> } {
  const client = wire.opts.client
  const names = () => {
    const open = wire.opts.config.projects
    const drawn = projects(wire.state).filter((name) => Object.hasOwn(open, name))
    return [...drawn, ...Object.keys(open).filter((name) => !drawn.includes(name))]
  }
  const opened = () =>
    names().flatMap((name) => {
      const rev = of.projectRev(name)
      return rev === null ? [] : [{ name, rev, closes: of.closes(name) }]
    })
  /** What a project is shown as: the setting its Rename changes. */
  const titleOf = (name: string) => {
    for (const group of of.settings.reachable()) {
      const one = group.settings.find((each) => each.path === `projects.${name}.title`)
      if (one !== undefined) return { value: one.value, was: settingRev(group, one) }
    }
    return undefined
  }
  // An instant, never a wall clock: this machine may be in another zone than the
  // device reading it, which says it on its own clock (`figures.js` `momentsIn`).
  const when = (at: number): string => new Date(at).toISOString()
  const schedules = () =>
    scheduleViews(client.schedules(), wire.live ?? null, wire.now(), (one) =>
      scheduleModel(client, one),
    )
  const work: WorkDoors = {
    config: () => wire.opts.config,
    queued: () => wire.live?.queued ?? [],
    schedules,
    agentsIn: (project) =>
      client
        .runs()
        .filter((run) => String(run.task).startsWith(`${project}/`) && sharesFolder(wire, project))
        .length,
    client,
    runNow: (id) => {
      const run = of.face().runNow
      if (run === undefined) return Promise.reject(new Error('Nothing here can run it now.'))
      return run(id)
    },
    moved: () => void wire.live?.refresh(),
    home: wire.opts.home,
    folders: (project) => foldersOf(wire, project),
  }
  /** The project one of these screens is about: the first, where none is named. */
  const about = (at: string) => (names().includes(at) ? at : (names()[0] ?? ''))
  const sessions = async (): Promise<ChatSessions | null> =>
    inTime(
      chatSessions(client, {
        harnesses: HARNESS_CHOICES.filter((one) => one.ready).map((one) => one.id),
        folders: [chatCwd({})],
      }),
      LOOK_MS,
      null,
    )

  const pages: Record<PlainName, (wanted: PlainWanted) => Promise<PlainPage> | PlainPage> = {
    settings: async (wanted) => {
      // Which rows are changed, and one row's history, from the Settings wire
      // (`changed`, `history`): the same answers the window's page draws.
      const at = wanted.find.trim() === '' ? settingsAt(wanted.at) : null
      const bumps =
        at?.kind === 'group' && holds(at.id, BUMP_GROUP) ? await readBumps(wire) : undefined
      const history =
        at?.kind === 'row'
          ? await inTime<SettingChange[] | 'unavailable'>(
              of.settings.history(at.path),
              LOOK_MS,
              'unavailable',
            ).catch((err: unknown) => {
              wire.note(err)
              return 'unavailable' as const
            })
          : undefined
      return settingsPage(of.settings.reachable(), wanted, bumps, {
        changed: of.settings.changed(),
        declared: wire.opts.extensions?.reaches() ?? {},
        ...(history === undefined ? {} : { history }),
      })
    },
    usage: (wanted) =>
      usagePage(wanted, (window, by) => usageNow(wire, window, by), wire.opts.config.workers.swap),
    start: (wanted) =>
      startPage(
        opened(),
        wanted,
        recentProjects(readRecents(wire.opts.home), wire.opts.config.projects)
          .map((one) => one.name)
          .filter((name) => !names().includes(name)),
        (project) => startSizes(wire.opts.config, { project, role: 'act' }),
      ),
    queued: (wanted) => queuedPage(work.queued(), names(), wanted),
    schedules: (wanted) =>
      schedulesPage(
        schedules(),
        names(),
        wanted,
        when,
        (one) => {
          const trouble = troubleOf(one)
          return trouble !== null && wasHushed(wire.state, one.id, trouble)
        },
        (one) => sizesForSchedule(client, one.id),
      ),
    branches: async (wanted) => {
      const at = about(wanted.at)
      if (at === '') return branchesPage(names(), null, wanted)
      const [shown, agents] = await Promise.all([branchesOf(work, at), agentBranches(work, at)])
      return branchesPage(names(), shown, wanted, agents)
    },
    search: async (wanted) => {
      const at = about(wanted.at)
      const find = wanted.find.trim()
      const found =
        at === '' || find === '' ? null : await searched(work.config, at, find, of.known())
      return searchPage(names(), at, found, wanted)
    },
    notes: (wanted) => notesPage(client.recallAll(), names(), wanted),
    extensions: async (wanted) => {
      const tools = of.face().tools
      if (tools === undefined) return plainNone('extensions', 'off')
      const asked = switchAt(wanted.at)
      const whole =
        asked === null || tools.whole === undefined
          ? null
          : await tools.whole(asked.kind, asked.name)
      if (asked !== null && whole !== null)
        return offeredBy(turnOnPage(asked, whole, wanted, of.known()), tools)
      // A control nothing could carry out is never drawn (`acted.ts`): a press
      // whose door this Tade has not handed over comes off the page.
      return offeredBy(
        extensionsPage(await tools.shown(), wanted, {
          servers: Object.keys(wire.opts.config.mcp.servers),
          actions: actionsPart(actionsHere(wire), names()),
        }),
        tools,
      )
    },
    templates: async (wanted) => {
      const name = publishAt(wanted.at)
      if (name === null) return templatesPage(await templates(client.home, wanted.at), wanted)
      const { personas } = await readPersonas(client.home)
      const now = await previewPublish({ home: client.home, name, personas })
      return publishPage(name, publishWhole(name, now), wanted, of.known())
    },
    updates: async (wanted) => {
      const updates = of.face().updates
      if (updates === undefined) return plainNone('updates', 'off')
      await updates.look()
      return updatesPage(updates.shown(), wanted, when)
    },
    chats: async (wanted) =>
      chatsPage(
        {
          open: chatsFrom(client.lanes().filter((lane) => lane.alive)),
          found: await sessions(),
          harnesses: HARNESS_CHOICES.filter((one) => one.ready),
          where: tilde,
          when,
        },
        wanted,
      ),
    folders: (wanted) => {
      const configured = wire.opts.config.projects
      const dir = expand(wanted.at === '' ? '~' : wanted.at, homedir())
      const folders = listFolders(dir, '', FOLDERS_MOST)
      const up = dirname(dir)
      return foldersPage(
        {
          rev: foldersRev(names()),
          open: opened().map((one) => {
            const title = titleOf(one.name)
            return title === undefined ? one : { ...one, title }
          }),
          recent: recentProjects(readRecents(wire.opts.home), configured).map((one) => ({
            name: one.name,
            path: tilde(one.root),
            open: names().includes(one.name),
          })),
          dir: tilde(dir),
          up: up === dir ? null : tilde(up),
          folders: folders.map((one) => ({
            name: one.name,
            path: tilde(one.path),
            repo: one.git !== null,
          })),
        },
        wanted,
      )
    },
    evaluations: (wanted) =>
      evaluationsPage(
        evaluationsFor(() => evaluationsNow(wire, 'all')?.evaluations ?? null),
        wanted,
      ),
    intake: (wanted) => intakePage(intakeOf(of.factory()), wanted),
    // The presses a device was missing, on screens of their own (`web-plain-presses.ts`).
    proposals: (wanted) => withProposalSizes(wire, proposalsPage(proposalsHere(wire), wanted)),
    finished: async (wanted) => {
      const tasks = finishedHere(wire)
      // Documents that could not be read are said at the machine, and every
      // finished agent is then named as maybe carrying one nobody read: the
      // warning before Close all is never dropped for not knowing.
      const documents = await documentsOf(client).catch((err: unknown) => {
        wire.note(err)
        return null
      })
      const unread = tasks.filter(
        (task) =>
          documents === null ||
          documents.some(
            (one) => one.task === task && one.triaged === null && one.state === 'written',
          ),
      )
      return finishedPage(tasks, unread, wanted)
    },
    skills: (wanted) => skillsPage(proposedSkills(wire.opts.home), wanted),
  }

  return {
    plain: {
      read: async (page, wanted) => {
        try {
          return plainOut(await pages[page](wanted), of.known())
        } catch (err) {
          wire.note(
            new Error(
              `the away view could not read ${page}: ${err instanceof Error ? err.message : err}`,
            ),
          )
          return plainNone(page, 'trouble')
        }
      },
    },
    acting: plainActing({
      home: client.home,
      settings: of.settings,
      client,
      known: of.known,
      projects: names,
      face: of.face,
      sessions,
      agent: of.agent,
      openAt: of.openAt,
      projectRev: of.projectRev,
      work,
    }),
  }
}

/** Whether the group of `GROUPS` named `id` holds today's group `held`. */
const holds = (id: string, held: string): boolean =>
  GROUPS.some((one) => one.id === id && one.holds.includes(held))

/** Whether a project's agents work in its own folder rather than one each. */
/** The agents of a project that work in a folder of their own, as the last look found them. */
function foldersOf(wire: Wiring, project: string): AgentFolder[] {
  const live = wire.live
  return (live?.tasks ?? []).flatMap(({ task, title }) => {
    const worktree = live?.worktreeOf(task) ?? null
    const facts = live?.factsOf(task) ?? null
    if (worktree === null || facts?.workspace !== 'worktree') return []
    if (!task.startsWith(`${project}/`)) return []
    const review = (live?.seenActions(task)?.review ?? null) !== null
    return [{ task, title: title || (task.split('/')[1] ?? task), worktree, review }]
  })
}

const sharesFolder = (wire: Wiring, project: string): boolean =>
  workspaceFor(wire.opts.config, project) === 'checkout'

/** The templates there are, and the one that is open with its draft or its newest version. */
async function templates(home: string, name: string) {
  const { templates: all } = await readTemplates(home)
  const names = all.map((one) => ({ name: one.name, versions: one.versions }))
  if (!all.some((one) => one.name === name)) return { names, open: null }
  const { personas } = await readPersonas(home)
  const draft = await readDraft(home, name)
  const versions = all.find((one) => one.name === name)?.versions ?? []
  const base = { name, versions, personas }
  let open: TemplateShown
  if (!('problem' in draft)) {
    open = { ...base, template: draft.template, snapshot: null, problem: null }
  } else if ('missing' in draft) {
    const published = await readPublished(home, name)
    open =
      'problem' in published
        ? { ...base, template: null, snapshot: null, problem: published.problem }
        : {
            ...base,
            template: published.template,
            snapshot: published.builtIn
              ? 'Tade ships this one. Give yours another name.'
              : 'A published version never changes.',
            problem: null,
          }
  } else open = { ...base, template: null, snapshot: null, problem: draft.problem }
  return { names, open }
}

/** The requests through the rows a device is sent already, newest first. */
function intakeOf(held: Pick<SnapshotInput, 'intake' | 'sources' | 'runs'>) {
  return {
    intake: [...held.intake]
      .sort((a, b) => b.at - a.at)
      .map((one) => {
        const row = intakeRow(one, BUDGET)
        return { ...row, title: row.title === null || row.title.more ? '' : row.title.words }
      }),
    sources: held.sources.map((one) => sourceRow(one)),
    runs: held.runs.map((one) => runRow(one, BUDGET)),
  }
}
