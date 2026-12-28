import { createHash } from 'node:crypto'
import type { AccountStatus } from './port.ts'

/**
 * Whose subscription a sign-in is, as a mark: the harness, how it is signed
 * in and who it said it is, hashed and cut short — so two machines signed in
 * as the same compare equal, and nothing that reads a plan is handed the
 * address itself. Null where it is not signed in or did not say who.
 */
export function identityOf(harness: string, status: AccountStatus): string | null {
  if (!status.signedIn || status.who === null || status.who.trim() === '') return null
  const said = [harness, status.method ?? '', status.who.trim().toLowerCase()].join('\n')
  return createHash('sha256').update(said).digest('hex').slice(0, 16)
}
