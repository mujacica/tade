import type { SettingConflict } from './carry.ts'

// What a conflict between two machines' settings says, where it is drawn —
// in a browser too (`pure.ts`). Apart from `carry.ts`, which compares keys by their
// `node:crypto` digest; it hands these on, so nothing that imports them from
// there changes.

/**
 * The conflict as said, once, on each machine: "approvals.mode: vps set ask
 * at 14:02, this machine set auto at 14:05; this machine’s kept". Each side
 * is named as the person names it — this machine, and the other by `there`,
 * what this one calls it (the remote's name) — never by two host names, which
 * may be one. `hm` is the clock face of a stamp, the caller's, so this stays pure.
 */
export function conflictSays(
  c: SettingConflict,
  hm: (wall: number) => string,
  there: string,
): string {
  const who = (side: 'kept' | 'lost') => (side === c.mine ? 'this machine' : there)
  const one = (side: 'kept' | 'lost') => {
    const { value, at } = c[side]
    return `${who(side)} set ${value === '' ? 'nothing' : value} ${at === null ? 'before anything wrote it down' : `at ${hm(at.wall)}`}`
  }
  return `${c.path}: ${one('lost')}, ${one('kept')}; ${who('kept')}’s kept.`
}
