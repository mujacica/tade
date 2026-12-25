import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ExtensionContext } from '@tade/extensions-core'

// Impeccable's free detector (Apache-2.0, https://github.com/pbakaus/impeccable),
// run on the UI files a task changed: the mechanical half of the gate, which
// names gradient text, overused fonts, kicker labels and the rest of what reads
// as generated, with a file and a line.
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
// no saved consent), every switch it has for staying quiet set, and
// `--no-config` so nothing in the project changes its rules.

export const ENGINE = '0.1.55'

/** The engine's digest per platform, as the package's own manifest records it. */
export const DIGESTS: Readonly<Record<string, string>> = {
  'impeccable-darwin-arm64': '2c3042a8ec4323a961a10d389292af8ef33b1daf6fea481385dc557965944d1e',
  'impeccable-darwin-x64': 'ab1ac8b8ab936e70e437d9a2481fdce9aac84859c6172e141fa64fd9072a61af',
  'impeccable-linux-x64': '54f0abcb38e1c05e61af8374ecec9bb9e44138f7f7defa1b63d9ebec0669c295',
  'impeccable-linux-arm64': '0f10c0d601c03a673aef0659578a238e6464abbcb89ae6893d8212e4b5e961b7',
}

/** The engine's file name on this platform, or null where none is published. */
export function assetFor(platform: string, arch: string): string | null {
  const name = `impeccable-${platform}-${arch}`
  return name in DIGESTS ? name : null
}

/** Where the engine is kept unless the settings say: Tade's home, never a project. */
export function enginePath(ctx: Pick<ExtensionContext, 'home' | 'settings'>): string {
  const said = ctx.settings.impeccable
  if (typeof said === 'string' && said.trim() !== '') return said.trim()
  return join(ctx.home, 'done-gate', 'bin', 'impeccable')
}

/** The lines that put the pinned engine where it is looked for, checked. */
export function installLine(path: string, asset: string): string {
  return [
    `mkdir -p "$(dirname ${path})"`,
    `curl -fsSL -o ${path} https://github.com/pbakaus/impeccable/releases/download/engine-v${ENGINE}/${asset}`,
    `echo "${DIGESTS[asset]}  ${path}" | shasum -a 256 -c`,
    `chmod +x ${path}`,
  ].join(' && ')
}

/** A file's sha256. */
export async function digestOf(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** Why the engine cannot run here, in words that fix it, or null when it can. */
export async function engineProblem(
  ctx: Pick<ExtensionContext, 'home' | 'settings'>,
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

/** One thing the detector found. */
export interface Tell {
  rule: string
  name: string
  file: string
  line: number | null
  snippet: string
}

/** What a run of the detector came to: what it found, or why it could not look. */
export type Detected =
  { ran: true; files: number; tells: Tell[] } | { ran: false; why: string; files: number }

/** The most files one run reads: past it, the rest are named as not read. */
export const FILES_MOST = 60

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

/** What the detector printed, as tells; null where it is not the shape it prints. */
export function tellsOf(stdout: string, root: string): Tell[] | null {
  let read: unknown
  try {
    read = JSON.parse(stdout || '[]')
  } catch (err) {
    if (err instanceof SyntaxError) return null
    throw err
  }
  if (!Array.isArray(read)) return null
  const strip = (file: string) => {
    const at = file.indexOf(`${root}/`)
    return at >= 0 ? file.slice(at + root.length + 1) : file
  }
  return read
    .filter((one): one is Record<string, unknown> => typeof one === 'object' && one !== null)
    .map((one) => ({
      rule: String(one.antipattern ?? ''),
      name: String(one.name ?? one.antipattern ?? ''),
      file: strip(String(one.file ?? '')),
      line: typeof one.line === 'number' && one.line > 0 ? one.line : null,
      snippet: String(one.snippet ?? '').slice(0, 100),
    }))
    .filter((one) => one.rule !== '')
}

/** Run the detector on the files, from the folder they are relative to. */
export async function detect(
  ctx: Pick<ExtensionContext, 'home' | 'settings' | 'exec'>,
  root: string,
  files: readonly string[],
): Promise<Detected> {
  const reading = files.filter((file) => existsSync(join(root, file))).slice(0, FILES_MOST)
  if (reading.length === 0) return { ran: true, files: 0, tells: [] }
  const problem = await engineProblem(ctx)
  if (problem) return { ran: false, why: problem, files: reading.length }
  const home = join(ctx.home, 'done-gate', 'impeccable-home')
  await mkdir(home, { recursive: true })
  const ran = await ctx.exec(enginePath(ctx), ['detect', '--json', '--no-config', ...reading], {
    cwd: root,
    timeoutMs: 120_000,
    env: quietEnv(home),
  })
  // It exits 0 or with the findings' count; anything it printed that is not
  // its list is the answer that it could not look.
  const tells = tellsOf(ran.stdout, root)
  if (tells === null) {
    return {
      ran: false,
      why: `the detector answered ${ran.code}: ${(ran.stderr || ran.stdout).trim().slice(0, 200)}`,
      files: reading.length,
    }
  }
  return { ran: true, files: reading.length, tells }
}
