// The browser modules these tests drive, which have no types of their own.

declare module '*/desk/away-screens.js' {
  import type { StillElement } from '../../web/scripts/still-dom.ts'

  export function mountServer(input: {
    ctx: {
      go(place: Record<string, unknown>): void
      session(): { device: string } | null
      home(): Record<string, unknown>
    }
    into: StillElement
  }): { open(at: string, step?: string | null): void }
}

declare module '*/assets/next/settings-home.js' {
  import type { StillElement } from '../../web/scripts/still-dom.ts'

  export function settingsHome(): {
    node: StillElement
    update(input: {
      tabs: readonly unknown[]
      chips: readonly unknown[]
      typed: string
      on: boolean
      home: boolean
      isServer?: boolean
    }): void
  }
}
