// The server desk's `desk/link-account.js`, as its test reads it: a browser module
// has no types of its own, so they are said here, as `desk-updates.d.ts` does.

declare module '*/desk/link-account.js' {
  /** What `/v1/link` answers about a button (`Connect.about`), as far as the words read it. */
  export interface Found {
    kind: 'identity' | 'credential'
    label: string
    name: string | null
    workspace: string | null
    confirms: boolean
    why: string | null
    mode?: 'personal' | 'team'
  }
  export function isAccountLink(hash: string): boolean
  export function linkWords(
    found: Found,
    why?: string | null,
  ): { title: string; press: string; why: string | null }
  export function doneWords(
    label: string,
    opts?: { already?: boolean; unconfirmed?: boolean },
  ): { title: string; line: string }
}
