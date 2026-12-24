import { homedir } from 'node:os'
import { saidIndexFile } from '@tade/core/home'
import { pathRoots } from '@tade/web'
import type { SaidAnswer, SaidAsk, SaidFound, SaidSearch, WorkSource } from '@tade/workbench'
import type { Wiring } from './context.ts'
import { knownHere } from './web-lanes.ts'
import type { AroundOut, SaidOut, WorkJob } from './work.ts'
import { WorkBusy, type WorkDoor } from './work-door.ts'

// Searching what agents said and did, as the window answers it: `ctrl+k`, an agent's
// `tade_search_said` and the orchestrator's alike (`@tade/workbench`'s `said.ts` has the why).
//
// Every record is read on the thread agents' records are read on (`work-door.ts`), never on the
// window's: a Pi Durable store is SQLite, read synchronously. Each is cleaned there by the rule of
// everything else sent out — the keys Tade knows, credential shapes, machine paths — so what a
// search shows is never more than the away view would.
//
// **What was said is read into an index once** (`saidIndexFile`, `work-said.ts`), each record from
// where it was last read to, and searched there; a thread that cannot open the index searches each
// record whole, as before it.
//
// Which agents: every agent lane the registry still holds, newest first, which is a finished
// task's too until its task is removed. A removed task's archived conversation is not looked in:
// opening one is unpacking it, and a search is not worth a hundred of those.

/** How many agents' records one search looks in at most, newest first. */
const AGENTS_MOST = 200

/** How many events either side of one a line read in place shows. */
const AROUND = 12

export interface SaidReading {
  search: SaidSearch
  /** One event and what came either side of it, cleaned. */
  around(task: string, n: number): Promise<AroundOut>
}

/** The search, through `door`; null where the window has no door to agents' records. */
export function saidThrough(wire: Wiring, door: WorkDoor | undefined): SaidReading | null {
  if (!door) return null
  const cleaning = (task: string) => ({
    known: knownHere(wire, wire.opts.config),
    places: placesOf(wire, task),
    roots: pathRoots(),
  })
  const sourcesOf = async (
    ask: SaidAsk,
  ): Promise<{ sources: WorkSource[]; unread: SaidAnswer['unread'] }> => {
    const lanes = wire.opts.client
      .lanes()
      .filter((lane) => lane.kind === 'agent')
      .filter((lane) => !ask.project || lane.task.split('/')[0] === ask.project)
      .filter((lane) => !ask.task || lane.task === ask.task)
      .sort((a, b) => (b.openedAt ?? b.startedAt) - (a.openedAt ?? a.startedAt))
      .slice(0, AGENTS_MOST)
    const unread: SaidAnswer['unread'] = []
    const sources = await Promise.all(
      lanes.map((lane) =>
        wire.opts.client.agentWork(lane.task).catch((err: unknown) => {
          // Where its record is could not be said: that agent is said as unread, never as silent.
          unread.push({ task: lane.task, why: err instanceof Error ? err.message : String(err) })
          return null
        }),
      ),
    )
    return { sources: sources.filter((one) => one !== null), unread }
  }
  const ask = (job: WorkJob) => door.ask(job, new AbortController().signal)
  /** Why the index could not be had, said at the machine once for as long as it is the same. */
  let troubled: string | null = null
  return {
    async search(asked) {
      const { sources, unread } = await sourcesOf(asked)
      if (sources.length === 0) return { found: [], unread, searched: 0 }
      try {
        const out = JSON.parse(
          (await ask({
            kind: 'said',
            sources: sources.map((source) => ({ source, cleaning: cleaning(source.task) })),
            words: asked.words,
            limit: asked.limit,
            index: saidIndexFile(wire.opts.home),
          })) as string,
        ) as SaidOut
        if (out.trouble !== undefined && out.trouble !== troubled)
          wire.note(new Error(`search read each agent's record whole: ${out.trouble}`))
        troubled = out.trouble ?? null
        return {
          found: out.found,
          unread: [...unread, ...out.unread],
          searched: sources.length,
          ...(out.behind ? { behind: out.behind } : {}),
        }
      } catch (err) {
        if (err instanceof WorkBusy)
          throw new Error('agents’ records are busy: ask again in a moment')
        throw err
      }
    },
    async around(task, n) {
      const source = await wire.opts.client.agentWork(task)
      if (!source) return { events: [], at: null }
      return JSON.parse(
        (await ask({
          kind: 'around',
          source,
          cleaning: cleaning(task),
          n,
          limit: AROUND,
        })) as string,
      ) as AroundOut
    },
  }
}

/**
 * Where a path in one agent's words is shortened to: where its task works (`.`), Tade's home and
 * the home directory — what the away view's reading of the same work goes by.
 */
function placesOf(wire: Wiring, task: string) {
  const worked = wire.live?.world?.projects
    .flatMap((project) => project.tasks)
    .find((one) => one.id === task)?.worktree
  return { work: worked ?? null, tade: wire.opts.home, home: homedir() }
}

export type { SaidAnswer, SaidFound }
