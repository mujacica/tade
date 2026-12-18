// What an agent has up in its own lane for a person: today only a question it
// asked with `tade_ask`, which holds its turn until somebody answers. Its kind
// is what `deriveState`'s reason says of it (`inLaneReason`).
//
// Pure and dependency-free, because the model, status and the window all read it.

export const IN_LANE_KINDS = ['permission', 'question', 'plan'] as const
export type InLaneKind = (typeof IN_LANE_KINDS)[number]

/**
 * The reason a task waiting on it is given, as `deriveState` writes it: a
 * question is asked of you, a yes/no wants permission.
 */
export function inLaneReason(up: { kind: InLaneKind; says: string }): string {
  return up.kind === 'permission' ? `wants permission: ${up.says}` : `asks you: ${up.says}`
}
