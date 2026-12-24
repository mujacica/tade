// The server desk's `desk/updates.js`, as its test reads it: a browser module
// has no types of its own, so they are said here, as `desk-settings-view.d.ts` does.

declare module '*/desk/updates.js' {
  import type { Interrupted, UpdateRun, UpdatesState } from '../src/self-update.ts'

  export interface Ask {
    title: string
    from?: string
    to?: string
    note?: string | null
    bullets: string[]
    yes: string
    tone: 'primary' | 'danger'
  }
  export function versionSaid(state: UpdatesState): string
  export function askedSaid(state: UpdatesState, now: number): string
  export function interruptsSaid(interrupts: readonly Interrupted[]): string
  export function runSaid(run: UpdateRun): string
  export function pressesOf(state: UpdatesState): {
    update: { on: boolean; why: string | null }
    restart: { on: boolean; why: string | null }
  }
  export function updateAsk(state: UpdatesState): Ask
  export function restartAsk(state: UpdatesState): Ask
}
