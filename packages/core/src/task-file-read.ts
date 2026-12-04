import { parse as parseYaml } from 'yaml'
import { KeptFile } from './kept-read.ts'
import { TaskFile } from './model.ts'

// A task's file, read and checked — once for as long as it stays the same file.
//
// The status beat read and parsed every task's `task.yaml` every 2 s: about
// 376,000 opens and 0.7 GB a day on 4 Dec 2026 (REREADS.md), for files that
// change when a task is made, queued, parked or finished. Now a beat stats each
// one and parses only one that changed (`KeptFile`).

/** A task file as read: its value, no file at all, or why it is not one. */
export type TaskFileRead =
  | { kind: 'ok'; value: TaskFile }
  | { kind: 'absent' }
  | { kind: 'invalid'; error: string }

function checked(text: string): TaskFileRead {
  try {
    const parsed = TaskFile.safeParse(parseYaml(text))
    if (parsed.success) return { kind: 'ok', value: parsed.data }
    const i = parsed.error.issues[0]
    return { kind: 'invalid', error: `${i?.path.join('.') || '(root)'}: ${i?.message}` }
  } catch (err) {
    return { kind: 'invalid', error: `invalid YAML: ${(err as Error).message.split('\n')[0]}` }
  }
}

// Handed out as a copy: callers change the file they were given before writing it back.
const kept = new KeptFile<TaskFileRead>(checked, (read) => structuredClone(read))

/** The task file at `path`. One that cannot be read at all is `absent`, as it always was. */
export async function readTaskFileAt(path: string): Promise<TaskFileRead> {
  try {
    return (await kept.read(path))?.value ?? { kind: 'absent' }
  } catch {
    return { kind: 'absent' }
  }
}
