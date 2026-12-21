import { type Config, roleOfTask, sourceOf, type TaskSize } from '@tade/core'
import { readTaskFile } from '@tade/workbench/tasks'
import { type MenuSubject, menuPanel } from '../panels/menu/state.ts'
import { type StartSizeChoice, sizeLabel } from '../start-size.ts'
import { startSizes } from '../start-size-route.ts'
import type { Wiring } from './context.ts'

export async function taskStartSizes(wire: Wiring, task: string) {
  return sizesForTask(wire.opts.home, wire.opts.config, task)
}

export async function sizesForTask(home: string, config: Config, task: string) {
  const file = await readTaskFile(home, task)
  const source = sourceOf(file)
  return {
    current: file?.size ?? ('medium' as const),
    choices: startSizes(
      config,
      {
        project: task.split('/')[0] ?? '',
        role: roleOfTask(file?.produces, file?.kind),
        ...(source ? { source } : {}),
      },
      file?.harness,
    ),
  }
}

export type StartSizeTarget =
  | { for: 'agent'; id: string }
  | { for: 'queue'; id: string }
  | { for: 'schedule'; id: string }
  | { for: 'proposal'; key: string }
  | { for: 'new'; project: string; intent: string }

export function askStartSize(
  wire: Wiring,
  target: StartSizeTarget,
  choices: readonly StartSizeChoice[],
  current: TaskSize = 'medium',
) {
  const subject: MenuSubject =
    target.for === 'new'
      ? { kind: 'new-agent-size', project: target.project, intent: target.intent, choices }
      : target.for === 'agent'
        ? { kind: 'agent-size', task: target.id, choices }
        : target.for === 'queue'
          ? { kind: 'queue-size', id: target.id, choices }
          : target.for === 'proposal'
            ? { kind: 'proposal-size', key: target.key, choices }
            : { kind: 'schedule-size', id: target.id, choices }
  const title = target.for === 'schedule' ? 'Size for future runs' : 'Start on which size?'
  const panel = menuPanel(subject, title)
  wire.put({
    ...wire.state,
    panel: {
      ...panel,
      index: Math.max(
        0,
        choices.findIndex((one) => one.size === current),
      ),
    },
  })
  wire.draw()
}

export function sizeItems({ choices }: { choices: readonly StartSizeChoice[] }) {
  return choices.map(({ size, model }) => ({ id: size, label: `${sizeLabel(size)} · ${model}` }))
}
