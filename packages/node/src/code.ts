import { existsSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { piBinary } from '@tade/harnesses-pi'
import type { SharedFolder } from '@tade/sandboxes-core'

// What of Tade's own code a box is shown, read-only and at the same path, so
// the line a boxed agent's adapter writes runs there as it does here: Claude
// Code's hook, status line and tool server (`harnesses-claude`'s `hook.mjs`,
// `statusline.mjs`, `mcp.ts`), Codex's hook and tool server
// (`harnesses-codex`'s `hook.mjs`, `mcp.ts`), pi's extension (`harnesses-pi`'s
// `tade.ts`, `compat.ts`) and pi itself.
//
// **In a checkout, the packages those import and nothing else of the tree.**
// There Tade's root is the whole repository — its `.git`, whatever somebody
// left untracked beside the packages, the scripts and tests — and none of it is
// a box's to read. Each package resolves the others through its own
// `node_modules` links, and third-party code is the root's `node_modules`,
// which pi and its dependencies are in.
//
// **Installed, the whole package**, because there it is the program and
// nothing else (`cut-a-release`: `packages/<name>/src/…`, the dependencies,
// the manifest and its notices), and its root manifest is needed:
// `tade-sh/core` resolves by self-reference against it. Only folders are
// shared, never a file on its own: gVisor's gofer could not make a file's
// mount point in a box Tade's own check runner started ("function not
// implemented"), where it could a folder's.
//
// `IN_BOX` is held to the imports of those files by `test/code.test.ts`: one
// that reaches a package not named here fails there, not in a box.

/** Where Tade is: the checkout it runs from, or the package it was installed as. */
export const TADE_ROOT = resolve(import.meta.dirname, '../../..')

/** Tade's packages whose code runs inside a box. */
export const IN_BOX = [
  'core',
  'harnesses/core',
  'harnesses/claude',
  'harnesses/codex',
  'harnesses/pi',
] as const

/** The `node_modules` pi was installed in, or null where it was not. */
function piModules(): string | null {
  try {
    // …/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js
    return resolve(piBinary(), '../../../../..')
  } catch (cause) {
    // Not installed is an answer: a box with no pi to run is shown none.
    if ((cause as Error).message.startsWith('pi CLI not found')) return null
    throw cause
  }
}

/** Whether Tade runs from a checkout of its repository, rather than as the package it is published as. */
export const isCheckout = (root: string) => existsSync(join(root, '.git'))

/** What of Tade a box is shown, all read-only. */
export function boxCode(root: string = TADE_ROOT, pi: string | null = piModules()): SharedFolder[] {
  const modules = join(root, 'node_modules')
  const shown: SharedFolder[] = isCheckout(root)
    ? IN_BOX.map((name) => ({ path: join(root, 'packages', name) }))
    : [{ path: root }]
  if (isCheckout(root) && existsSync(modules)) shown.push({ path: modules })
  // pi where it was put outside what is shown already: an install that hoisted it.
  if (pi && !isShown(shown, pi) && existsSync(pi)) shown.push({ path: pi })
  return shown
}

/** Whether `path` is one of `shown`, or inside one. */
export function isShown(shown: readonly SharedFolder[], path: string): boolean {
  return shown.some((one) => path === one.path || path.startsWith(one.path + sep))
}
