import { rmSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import type { MessagePort } from 'node:worker_threads'
import type { SaidIndex } from '@tade/journal-index-core'
import { WorkKept } from '@tade/web'
import type { WorkSource } from '@tade/workbench'
import { runWorkJob, type WorkAdapter, type WorkReading } from './work.ts'
import type { FromWork, ToWork } from './work-door.ts'

/** How many adapters are kept: one for each harness and account agents are followed in. */
const KEPT = 16

/**
 * The index of what was said at a file, opened once and kept for as long as the thread lives. One
 * that will not open is deleted and made again, because it is derived; one that still will not is
 * why, and each record is searched whole instead.
 */
export function keptSaid(open: (path: string) => SaidIndex): (path: string) => SaidIndex | Error {
  const held = new Map<string, SaidIndex | Error>()
  const opened = (path: string): SaidIndex | Error => {
    try {
      return open(path)
    } catch (first) {
      for (const end of ['', '-wal', '-shm']) rmSync(`${path}${end}`, { force: true })
      try {
        return open(path)
      } catch (again) {
        return new Error(
          `the index of what was said would not open (${String(first)}), nor once made again: ${String(again)}`,
        )
      }
    }
  }
  return (path) => {
    const kept = held.get(path) ?? opened(path)
    held.set(path, kept)
    return kept
  }
}

/** The thread's own end: everything it is asked, answered or said to have failed. */
export function serveWork(
  port: MessagePort,
  make: (source: WorkSource) => WorkAdapter,
  said?: (path: string) => SaidIndex,
): void {
  const stopped = new Set<number>()
  const going = new Set<number>()
  // One each, because an adapter remembers where it found a record.
  const adapters = new Map<string, WorkAdapter>()
  const reading: WorkReading = {
    adapter(source) {
      const key = JSON.stringify([source.harness, source.options])
      const kept = adapters.get(key) ?? make(source)
      adapters.delete(key)
      adapters.set(key, kept)
      const oldest = adapters.keys().next().value
      if (adapters.size > KEPT && oldest !== undefined) adapters.delete(oldest)
      return kept
    },
    wait: (ms) => wait(ms),
    now: () => Date.now(),
    text: null,
    kept: new WorkKept(),
    ...(said ? { said: keptSaid(said) } : {}),
  }
  const say = (said: FromWork) => port.postMessage(said)
  port.on('message', (said: ToWork) => {
    if ('stop' in said) {
      if (going.has(said.id)) stopped.add(said.id)
      return
    }
    const { id, job } = said
    going.add(id)
    runWorkJob(job, reading, () => stopped.has(id))
      .then(
        (answer) => say({ id, answer }),
        (err: unknown) => say({ id, failed: err instanceof Error ? err.message : String(err) }),
      )
      .finally(() => {
        going.delete(id)
        stopped.delete(id)
      })
  })
  // Only now is a deadline fair: what was sent before this waited on loading.
  say({ ready: true })
}
