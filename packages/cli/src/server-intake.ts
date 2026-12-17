import { titlesOf } from '@tade/app/wire/web-factory'
import {
  type Config,
  INTAKE_SOURCES,
  type InboxRow,
  type IntakeGrantRead,
  type IntakeSource,
  intakeItem,
  loadConfig,
  watchedFrom,
} from '@tade/core'
import type { ExtensionHost } from '@tade/extensions-core'
import type { HeldIntake } from '@tade/server'
import {
  approveIntake,
  inboxFrom,
  intakeGrant,
  refuseIntake,
  retryIntake,
  type Workbench,
} from '@tade/workbench'

// What a person at the server's machine does about a request from outside —
// approve it, refuse it, try it again — asked over the server's own socket
// (`tade server intake approve|refuse|retry`) of the one Tade that holds
// intake. The three doors are the workbench's (`intake-acts.ts`); this is only
// what the held Tade hands them that nothing else can: the config as the file
// says it now, and — for a retry — a source to ask again, because only the
// Tade that runs the extensions can.

/** The doors the held Tade hands the server (`Server.holdIntake`). */
export function heldIntake(held: {
  client: Workbench
  extensions: Pick<ExtensionHost, 'look'>
  configPath: string
  /** What the config said when the Tade opened, for a file that no longer parses. */
  config: Config
}): HeldIntake {
  const { client } = held
  return {
    // The desk's Intake: the rows as the CLI and the window fold them, each
    // source's grant as the file says it now — what an act would be checked
    // against — and the titles the watches found, as the away view reads them.
    read: async () => {
      const now = await loadConfig(held.configPath)
      const config = now.ok ? now.config : held.config
      const grants: Partial<Record<IntakeSource, IntakeGrantRead>> = {}
      for (const source of INTAKE_SOURCES) grants[source] = intakeGrant(config, source)
      const events = await client.log.read({})
      const rows = await inboxFrom({ home: client.home, events })
      return { rows, grants, titles: Object.fromEntries(titlesOf(events)) }
    },
    // The grant is read from the file as it is now, and the source is asked
    // again by the queue as it starts.
    approve: async (ask) => {
      const now = await loadConfig(held.configPath)
      const acted = await approveIntake(client, {
        item: ask.item,
        start: ask.start,
        by: 'you',
        config: now.ok ? now.config : held.config,
      })
      return { said: acted.said, tasks: [...acted.tasks] }
    },
    // Written down and parked; the outbox's own fold says `declined` back
    // where the grant replies, never the reason.
    refuse: async (ask) => {
      const acted = await refuseIntake(client, {
        item: ask.item,
        ...(ask.why ? { why: ask.why } : {}),
        by: 'you',
      })
      return { said: acted.said, tasks: [...acted.tasks] }
    },
    retry: async (ask) => {
      const acted = await retryIntake(client, {
        item: ask.item,
        by: 'you',
        again: (row) => askAgain(held.extensions, client, row),
      })
      return { said: acted.said, tasks: [...acted.tasks] }
    },
  }
}

/**
 * Ask the source for one request again and put it through the one delivery
 * door, as a person asked (`again`): `takeIntake` reads the grant, compares the
 * revision and recognises the work a failed attempt already made.
 *
 * **One look, from the start, and nothing about it written down.** The look is
 * the watch's own, asked without the cursor its schedule keeps, because the
 * request this is about may be behind that cursor — a delivery that gave up was
 * remembered as found. It writes no `watch_checked`, so the schedule's own next
 * look starts where it would have, and a request the source no longer offers
 * is said rather than taken for gone.
 */
export async function askAgain(
  extensions: Pick<ExtensionHost, 'look'>,
  client: Pick<Workbench, 'schedules' | 'watchFound' | 'log'>,
  row: InboxRow,
): Promise<string> {
  const schedule = client.schedules().find((one) => one.id === row.schedule)
  if (schedule?.does.kind !== 'watch') {
    throw new Error(
      `${row.externalId} came through ${row.schedule || 'a watch'}, which this Tade no longer has: nothing can ask ${row.source} for it again`,
    )
  }
  const watched = watchedFrom(await client.log.read({}), schedule.id)
  const looked = await extensions.look(schedule.does.watch, {
    project: schedule.project,
    input: schedule.does.input,
    since: null,
    // Back from another machine, what came before it was that one's.
    turnedOn: watched.elsewhereAt ?? schedule.created,
  })
  const finding = looked.found.find((one) => one.intake && intakeItem(one.intake) === row.item)
  if (!finding) {
    throw new Error(
      `${row.source} no longer offers ${row.externalId} to ${schedule.name}: there is nothing to take in again`,
    )
  }
  const agent = await looked.agent(finding)
  const { said, task } = await client.watchFound(schedule.id, finding, {
    agent: { ...agent, links: agent.links ?? finding.links ?? [] },
    again: true,
  })
  return (
    said ??
    (task
      ? `${row.externalId} is taken in again as ${task}`
      : `${row.externalId} was asked for again`)
  )
}
