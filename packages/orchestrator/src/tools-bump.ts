import type { OrchestratorTool } from './tools-extension.ts'

export function bumpTools(
  rpc: (method: string, params: Record<string, unknown>) => Promise<unknown>,
): OrchestratorTool[] {
  return [
    {
      name: 'tade_task_bump',
      label: 'tade: task size bump',
      description:
        'Move one running local agent up one configured task size (small → medium → large), or undo its one bump. Give a sentence explaining why. Use it for a real scope correction, not a queue wait, a provider refusal, shared files, or on a judge probability alone. The workbench waits for an idle conversation and refuses an unavailable or unauthorized route; a held result has not changed size. Undo does not restore the right to bump again.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['task', 'action', 'reason'],
        properties: {
          task: { type: 'string', description: 'exact task id, as tade_status lists it' },
          action: { type: 'string', enum: ['bump', 'undo'] },
          reason: { type: 'string', description: 'one sentence saying why' },
        },
      },
      run: (params) => rpc('worker/bump', params),
    },
  ]
}
