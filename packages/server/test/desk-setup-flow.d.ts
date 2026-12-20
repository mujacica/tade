// The server desk's `desk/setup-flow.js`, as its test reads it: a browser
// module has no types of its own, so they are said here, as `desk-for-you.d.ts` does.

declare module '*/desk/setup-flow.js' {
  import type { Wizard, WizardApp, WizardId } from '../src/wizard.ts'

  export interface Explained {
    said: string
    fix: string | null
    details: string | null
  }
  export interface AppStep {
    say: string
    copy?: string | null
    open?: string
    openSays?: string
    field?: { name: string; label: string; placeholder?: string; plain?: boolean }
    also?: { name: string; label: string; plain?: boolean }
  }
  export const STEPS: WizardId[]
  export const SCREENS: string[]
  export const NEXT_SAID: Record<WizardId, string>
  export function screenAfter(screen: string): string
  export function screenOf(asked: string | null, wizard: Wizard | null): string
  export function stepLine(wizard: Wizard, id: WizardId, also?: string | null): string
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
  export interface ChecklistRow {
    id: WizardId
    title: string
    need: string
    state: 'done' | 'todo' | 'failed' | 'locked'
    said: string
    next: string | null
    why: Explained | null
    act: { label: string; does: 'open' | 'retry' } | null
  }
  export function checklist(wizard: Wizard): ChecklistRow[]
  export function checklistSaid(wizard: Wizard): { title: string; line: string }
  export function setupCount(wizard: Pick<Wizard, 'done' | 'of'> | null): string
  export function linkAnother(origin: string): {
    run: string | null
    refused: string | null
    steps: string[]
  }
}
