import { type Config, type ThreadFold, threadAgentOf, threadModelOf } from '@tade/core'
import type { ThreadModelOut } from '@tade/web/threads-out'
import { threadAgentsFrom } from '@tade/workbench'
import type { LaneRecord } from '@tade/workbench/registry'
import type { ThreadModelShown, ThreadsFacts } from '../frame.ts'
import { DRAFT_MODEL } from '../view/threads.ts'

// What the Threads place's chips and rows say beside the fold (design §4.1, §5.3):
// what each topic, each channel and a draft runs on (`threadModelOf`, through
// `ThreadMore`, the same answer tade/1 gives a phone), and how each topic's own
// agent stands — working while its lane is in a turn, idle while it waits, and
// nothing where none is running (the head says `stopped` only for one that ran).
//
// Read from the registry, which is in memory, and the config: no child process,
// no file, so it may be asked while the window draws (`Threads.figured` asks it
// once per fold and every `FIGURES_MS` at most).

/** What `ThreadMore` answers here: its resolver for a thread and a channel. */
export interface ModelsFor {
  modelOf(thread: { key: string; home: string }): ThreadModelOut | null
  channelModel(channel: string): ThreadModelOut
}

/** What is read of the workbench: its lanes, and whether one is in a turn. */
export interface LanesFor {
  lanes(): readonly LaneRecord[]
  turnOf(run: string): 'running' | 'idle' | 'unknown'
}

const shown = (out: ThreadModelOut): ThreadModelShown => ({
  label: out.label,
  from: out.from,
  account: out.account,
  pending: out.pending,
})

/**
 * Every topic's and channel's model, the draft's under `draft` (its told model,
 * then its channel, joined by a NUL as `Threads.figured` hands it), and how each
 * running topic agent stands.
 */
export function threadFigures(
  client: LanesFor,
  config: Config,
  models: ModelsFor,
  fold: Pick<ThreadFold, 'threads'>,
  channels: readonly string[],
  draft: string | null,
): { models: NonNullable<ThreadsFacts['models']>; agents: NonNullable<ThreadsFacts['agents']> } {
  const out = new Map<string, ThreadModelShown>()
  for (const thread of fold.threads) {
    if (threadAgentOf(thread.key) === null) continue
    const one = models.modelOf(thread)
    if (one !== null) out.set(thread.key, shown(one))
  }
  for (const channel of channels) out.set(channel, shown(models.channelModel(channel)))
  if (draft !== null) {
    const [model = '', place = ''] = draft.split('\0')
    const resolved = threadModelOf(config, place, model === '' ? undefined : { model })
    out.set(DRAFT_MODEL, {
      label: resolved.label,
      from: resolved.from,
      account: resolved.account,
      pending: false,
    })
  }
  const agents = new Map<string, 'working' | 'idle'>()
  for (const one of threadAgentsFrom(client.lanes() as LaneRecord[])) {
    agents.set(one.topic, client.turnOf(one.id) === 'running' ? 'working' : 'idle')
  }
  return { models: out, agents }
}
