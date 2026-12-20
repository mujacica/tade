// The server desk's `desk/setup-flow.js`, as its test reads it: a browser
// module has no types of its own, so they are said here, as `desk-for-you.d.ts` does.

declare module '*/desk/setup-flow.js' {
  import type { BoardGroup, BoardId, BoardKey, Wizard, WizardApp } from '../src/wizard.ts'

  export interface Explained {
    said: string
    fix: string | null
    details: string | null
  }
  export interface AppStep {
    say: string
    copy?: string | null
    keepOffered?: boolean
    open?: string
    openSays?: string
    field?: { name: string; label: string; placeholder?: string; plain?: boolean }
    also?: { name: string; label: string; plain?: boolean }
    /** Several fields at once: the Slack card's reaction for each state. */
    fields?: { name: string; label: string; placeholder?: string; plain?: boolean }[]
    /** Every URL to set in the service's own settings, each named by where it goes. */
    urls?: { label: string; url: string | null }[]
    /** What is not right yet, said under the step. */
    warn?: string | null
  }
  export const REACTION_SAID: Record<string, string>
  export const GROUP_SAID: Record<BoardGroup, string>
  export const NEXT_SAID: Record<BoardId, string>
  export function screenOf(asked: string | null, wizard: Wizard | null): BoardId | null
  export function waitsSaid(msLeft: number): string
  export interface SetupRead {
    boot?: string
    restart?: { pending: string[] }
  }
  export function restartSeen<T extends SetupRead>(how: {
    was: string | null | undefined
    read: () => Promise<T | null>
    sleep: (ms: number) => Promise<void>
    now: () => number
    waitMs?: number
    everyMs?: number
  }): Promise<{ ok: string; got: T }>
  export function explain(why: unknown, about?: { account?: string }): Explained
  export interface SignInStage {
    label: string
    state: 'done' | 'now' | 'later' | 'failed'
    note: string | null
  }
  export function signInStages(at: {
    account: string
    device?: boolean
    at: string
    ms?: number
    within?: number | null
    failed?: boolean
  }): SignInStage[]
  export function appSteps(app: WizardApp): AppStep[]
  export const ENVIRONMENT_WORD: Record<
    'none' | 'proposed' | 'unbuilt' | 'building' | 'failed' | 'ready',
    string
  >
  export function lineDiff(
    was: string | null,
    now: string,
  ): Array<{ mark: ' ' | '-' | '+'; line: string }>
  export interface BoardRowSaid {
    id: BoardId
    group: BoardGroup
    title: string
    keys: BoardKey[]
    main: boolean
    state: 'done' | 'todo' | 'failed' | 'locked'
    said: string
    next: string | null
    why: Explained | null
    act: { label: string; does: 'open' | 'connect'; server?: string } | null
  }
  export function boardRows(wizard: Wizard): BoardRowSaid[]
  export function boardSaid(wizard: Wizard): { title: string; line: string }
  export function setupCount(wizard: Pick<Wizard, 'toDo'> | null): string
  export function boardLine(wizard: Pick<Wizard, 'toDo' | 'working'>): string
  export function linkAnother(origin: string): {
    run: string | null
    refused: string | null
    steps: string[]
  }
}
