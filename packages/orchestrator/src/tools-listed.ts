import { readFileSync } from 'node:fs'
import type { OrchestratorTool } from './tools-extension.ts'

// Tade's extensions' tools, as the orchestrator is given them: listed when Tade
// started this orchestrator (`writeToolList`), run by Tade, which is where their
// settings, secrets and window are.
//
// Like everything pi loads, this file imports nothing from the Tade workspace.

/** One tool as Tade listed it. */
interface Listed {
  name: string
  label: string
  description: string
  parameters: Record<string, unknown>
}

/** The extension tools Tade listed for this orchestrator, or none. */
function listed(): Listed[] {
  const path = process.env.TADE_EXTENSION_TOOLS
  if (!path) return []
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown
    return Array.isArray(parsed)
      ? parsed.filter((one) => typeof one?.name === 'string' && typeof one?.parameters === 'object')
      : []
  } catch {
    return []
  }
}

export function listedTools(
  rpc: (method: string, params: Record<string, unknown>) => Promise<unknown>,
): OrchestratorTool[] {
  return listed().map((spec) => ({
    name: spec.name,
    label: spec.label,
    description: spec.description,
    parameters: spec.parameters,
    run: async (p, callId) => rpc('extension/call', { tool: spec.name, input: p, callId }),
  }))
}
