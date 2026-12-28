import { existsSync, readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { storePath } from '../../packages/harnesses/durable/src/index.ts'
import type { DurableLaunch } from '../../packages/harnesses/durable/src/launch.ts'
import { aTurn, aWrite, stored } from '../../packages/harnesses/durable/test/stored.ts'

// A durable agent's conversation, put where the adapter reads it — under a Tade home's run folder
// (`<home>/runs`, the `runDir` the workbench gives every adapter) — and the launch file a durable
// lane is started with. What every test that once wrote a pi session or a Claude Code transcript to
// stand for "this agent has a conversation" writes instead: a real Pi Durable store, written by a
// real Harness on pi-ai's faux provider (`harnesses/durable/test/stored.ts`), never a guessed shape.

/**
 * End a Tade home's agent host, which outlives every window by design: a test that closes a window
 * on a running agent hands that agent to it, and `stopEverything` on the next window stops only
 * what that window supervises.
 */
export function endDurableHost(home: string): void {
  const lock = join(home, 'runs', 'durable', 'host.lock')
  if (!existsSync(lock)) return
  try {
    process.kill(Number(readFileSync(lock, 'utf8').trim()), 'SIGTERM')
  } catch {
    // Gone already.
  }
}

/** Where a Tade home keeps a task's store: what the workbench's adapters read. */
export function durableStoreOf(home: string, task: string): string {
  return storePath(join(home, 'runs'), task)
}

/**
 * A task's agent that has talked: a store holding one turn — something sent, a call and its answer,
 * a reply — so the adapter answers `hasConversation` with yes. `said` is what it was sent.
 */
export async function durableConversation(
  home: string,
  task: string,
  cwd: string,
  said = 'go on',
): Promise<string> {
  const path = durableStoreOf(home, task)
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const one = await stored(path, cwd, aTurn('c0', 'Done.'))
  try {
    await one.turn(said)
  } finally {
    await one.close()
  }
  return path
}

/**
 * A task's agent that wrote a file: a store holding one turn whose call is pi's own `write` of
 * `file`, answered as it worked. What its harness's record says it wrote after a restart.
 */
export async function durableWrote(
  home: string,
  task: string,
  cwd: string,
  file: string,
): Promise<string> {
  const path = durableStoreOf(home, task)
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const one = await stored(path, cwd, aWrite('w1', file))
  try {
    await one.turn('write it')
  } finally {
    await one.close()
  }
  return path
}

/** What a store says its conversation spent, on one model, as `pi.usage` keeps it. */
export interface DurableSpent {
  /** `provider/model`, the key `pi.usage` files a model's total under. */
  model: string
  tokens: number
  usd: number
  /** Whether OpenRouter reported this total rather than pi estimating it from the catalog. */
  fromProvider?: boolean
}

/**
 * Set what a task's store says it spent, as the agent host would after more answers: a new base
 * of its `pi.usage` document, the one total per model the adapter's `spent` reads, and its newest
 * answer given by that model. A store must be
 * there already (`durableConversation`); calling this again is the agent having worked on.
 */
export function durableSpent(home: string, task: string, spent: DurableSpent): void {
  const db = new DatabaseSync(durableStoreOf(home, task))
  try {
    const doc = db
      .prepare(
        `SELECT id FROM documents WHERE kind = 'pi.usage' AND scope_kind = 'conversation'
         AND owner_id = 1 AND retired_at IS NULL ORDER BY created_at DESC LIMIT 1`,
      )
      .get() as { id: number } | undefined
    if (!doc) throw new Error(`${task}'s store keeps no pi.usage: write a conversation first`)
    const last = db
      .prepare(
        'SELECT max(seq) AS seq, max(version) AS version FROM document_revisions WHERE document_id = ?',
      )
      .get(doc.id) as { seq: number; version: number }
    const usage = {
      models: {
        [spent.model]: {
          input: spent.tokens,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: spent.tokens,
          cost: {
            input: spent.usd,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            total: spent.usd,
            ...(spent.fromProvider === undefined ? {} : { totalFromProvider: spent.fromProvider }),
          },
        },
      },
      tools: {},
    }
    // And its newest answer on that model, as it is when that model gave it: the model a store's
    // spend is filed under is its newest answer's.
    const slash = spent.model.indexOf('/')
    db.prepare(
      `UPDATE entries SET record = json_set(record, '$.model[0].provider', ?, '$.model[0].model', ?)
       WHERE id = (SELECT id FROM entries WHERE conversation_id = 1
         AND json_extract(record, '$.kind') = 'pi.assistant' ORDER BY id DESC LIMIT 1)`,
    ).run(spent.model.slice(0, slash), spent.model.slice(slash + 1))
    db.prepare(
      `INSERT INTO document_revisions (document_id, seq, kind, version, content)
       VALUES (?, ?, 'base', ?, ?)`,
    ).run(doc.id, last.seq + 1, last.version + 1, JSON.stringify(usage))
  } finally {
    db.close()
  }
}

/**
 * The launch file a durable lane was started with, read back: what it was told to say after its
 * own instructions, which model and how hard it thinks. A durable lane's line is `view.ts <file>`,
 * so this is what a test reads where it once read `--append-system-prompt` or `--model` off the line.
 */
export function durableLaunchOf(args: readonly string[]): DurableLaunch {
  const file = args.find((arg) => arg.endsWith('.launch.json'))
  if (!file) throw new Error(`not a durable lane's line: ${args.join(' ')}`)
  return JSON.parse(readFileSync(file, 'utf8')) as DurableLaunch
}
