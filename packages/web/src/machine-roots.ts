import { readdirSync } from 'node:fs'
import { FALLBACK_ROOTS, type MachineRoots } from './fields.ts'

// The machine's own answer to which leading-slash words are paths. Read once
// when the away server starts (`webServer`), never for each word or request.

interface TopLevel {
  name: string
  isDirectory(): boolean
  isSymbolicLink(): boolean
}

const topLevel = (): readonly TopLevel[] => readdirSync('/', { withFileTypes: true })

/**
 * The folders actually at `/`, lowercased for the path rule. Folder symlinks
 * count (`/bin` and `/lib` often are ones); plain files do not. A failed read
 * is handed to `onError` and keeps the old generous list rather than making
 * every route look like a path.
 */
export function machineRoots(
  onError: (error: unknown) => void,
  read: () => readonly TopLevel[] = topLevel,
): MachineRoots {
  try {
    return new Set(
      read()
        .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
        .map((entry) => entry.name.toLowerCase()),
    )
  } catch (error) {
    onError(error)
    return FALLBACK_ROOTS
  }
}
