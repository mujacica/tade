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
    also?: { name: string; label: string }
  }
  export const STEPS: WizardId[]
  export const SCREENS: string[]
  export const NEXT_SAID: Record<WizardId, string>
  export function screenAfter(screen: string): string
  export function screenOf(asked: string | null, wizard: Wizard | null): string
  export function stepLine(wizard: Wizard, id: WizardId, also?: string | null): string
  export function waitsSaid(msLeft: number): string
  export function explain(why: unknown, about?: { harness?: string }): Explained
  export function appSteps(app: WizardApp): AppStep[]
}
