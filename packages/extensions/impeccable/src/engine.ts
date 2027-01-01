import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { join } from 'node:path'
import { shellWord } from '@tade/core'
import type { ExtensionContext } from '@tade/extensions-core'

// Impeccable's free detector (Apache-2.0, https://github.com/pbakaus/impeccable):
// fixed rules, no model and no key, which name gradient text, overused fonts,
// kicker labels and the rest of what reads as generated, with a file and a line.
//
// **Pinned, checked, and never fetched here.** The engine is a single binary
// per platform, and the version and its digest are written below — the
// digests from the package's own `skill/scripts/engine-checksums.txt` for
// engine 0.1.55 (npm `impeccable@4.13.20`). Nothing installs anything (Tade's
// rule about the machine): the binary is looked for where the setting or
// Tade's home says, its digest is checked before every run, and a missing or
// different one is said with the line that installs the pinned one.
//
// **Never phoning home.** It runs with a home of its own (no sign-in, no taste,
// no saved consent) and every switch it has for staying quiet set.

export const ENGINE = '0.1.55'

/** The engine's digest per platform, as the package's own manifest records it. */
export const DIGESTS: Readonly<Record<string, string>> = {
  'impeccable-darwin-arm64': '2c3042a8ec4323a961a10d389292af8ef33b1daf6fea481385dc557965944d1e',
  'impeccable-darwin-x64': 'ab1ac8b8ab936e70e437d9a2481fdce9aac84859c6172e141fa64fd9072a61af',
  'impeccable-linux-x64': '54f0abcb38e1c05e61af8374ecec9bb9e44138f7f7defa1b63d9ebec0669c295',
  'impeccable-linux-arm64': '0f10c0d601c03a673aef0659578a238e6464abbcb89ae6893d8212e4b5e961b7',
}

/** What reading the engine's place and switch takes: any extension's context has it. */
export type EngineCtx = Pick<ExtensionContext, 'home' | 'settings' | 'beside'>

/** The engine's file name on this platform, or null where none is published. */
export function assetFor(platform: string, arch: string): string | null {
  const name = `impeccable-${platform}-${arch}`
  return name in DIGESTS ? name : null
}

/**
 * Where the engine is: what whoever asks has set for itself, this extension's
 * own setting, the done-gate's, which is where it was set before this was an
 * extension, and else the done-gate's folder in Tade's home, where the pinned
 * one already is on a machine that installed it then.
 */
export function enginePath(ctx: EngineCtx): string {
  for (const said of [
    ctx.settings.impeccable,
    ctx.beside?.('impeccable')?.settings.engine,
    ctx.beside?.('done-gate')?.settings.impeccable,
  ]) {
    if (typeof said === 'string' && said.trim() !== '') return said.trim()
  }
  return join(ctx.home, 'done-gate', 'bin', 'impeccable')
}

/** The line that puts the pinned engine where it is looked for: checked before it takes that name. */
export function installLine(path: string, asset: string): string {
  const coming = shellWord(`${path}.new`)
  return [
    `mkdir -p ${shellWord(join(path, '..'))}`,
    `curl -fsSL -o ${coming} https://github.com/pbakaus/impeccable/releases/download/engine-v${ENGINE}/${asset}`,
    `echo ${shellWord(`${DIGESTS[asset]}  ${path}.new`)} | shasum -a 256 -c`,
    `chmod +x ${coming}`,
    `mv ${coming} ${shellWord(path)}`,
  ].join(' && ')
}

/** A file's sha256. */
async function digestOf(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** Why the engine cannot run here, in words that fix it, or null when it can. */
export async function engineProblem(
  ctx: EngineCtx,
  platform: string = process.platform,
  arch: string = process.arch,
): Promise<string | null> {
  const asset = assetFor(platform, arch)
  if (!asset) return `Impeccable publishes no engine for ${platform}-${arch}`
  const path = enginePath(ctx)
  if (!existsSync(path)) {
    return `Impeccable's detector (engine ${ENGINE}) is not at ${path}: ${installLine(path, asset)}`
  }
  const digest = await digestOf(path)
  if (digest !== DIGESTS[asset]) {
    return `${path} is not Impeccable engine ${ENGINE} (its sha256 is ${digest.slice(0, 12)}…, the pinned one ${DIGESTS[asset]?.slice(0, 12)}…): ${installLine(path, asset)}`
  }
  return null
}

/** The environment the engine runs with: a home of its own, and every quiet switch it has. */
export function quietEnv(home: string): Record<string, string> {
  return {
    HOME: home,
    IMPECCABLE_NO_TELEMETRY: '1',
    DO_NOT_TRACK: '1',
    IMPECCABLE_NO_TASTE: '1',
    IMPECCABLE_NO_SIGN_IN_OFFER: '1',
    IMPECCABLE_NO_BROWSER: '1',
    IMPECCABLE_NO_KEYCHAIN_PROMPT: '1',
    IMPECCABLE_CREDENTIAL_STORE: 'file',
  }
}
