import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { type Bundle, binariesIn } from './bundle.ts'

// Signed so a Mac that downloaded it opens it: every binary in the folder
// `bundle.ts` makes, the app around it where it is given one, and Apple's
// notarisation of the whole.
//
//   pnpm run sign <folder | Tade.app>               sign, and check what was signed
//   pnpm run sign <folder | Tade.app> --notarise    that, then send it to Apple and staple it
//   pnpm run sign --missing                         what this Mac has not got for it
//
//   --identity "Developer ID Application: …"   which certificate, where there are several
//   --profile <name>                           the notary credentials' name; `tade-notary`
//   --entitlements <file>                      the app's own; what it was built with unless said
//
// **Every binary on its own, from the inside out.** `codesign --deep` would
// give Node's entitlement to the app and the app's to Node, and passes over
// what is not where a bundle keeps code.
//
// **Only Node has entitlements**, those its platform's row says (`PLATFORMS`):
// `allow-jit`, and on Intel `allow-unsigned-executable-memory` too. Node's
// makers sign it with more. Library validation stays on, since everything it
// loads here is signed by the same team; and `get-task-allow` comes off, which
// would let any program attach to it — and Apple refuses to notarise.
//
// What it cannot do without is a certificate only the account's owner can
// make, so what is missing is all said at once, before anything is touched.

export const PROFILE = 'tade-notary'

/** The names in `security find-identity`'s answer that sign for a download. */
export function developerIds(said: string): string[] {
  return [...new Set([...said.matchAll(/"(Developer ID Application: [^"]+)"/g)].map((m) => m[1]))]
    .filter((one) => one !== undefined)
    .sort()
}

/** What is wanted of this Mac and is not here, a sentence each with what puts it right. */
export function missing(has: {
  mac: boolean
  tools: boolean
  identities: readonly string[]
  identity: string | null
  /** Whether notary credentials are kept under the profile; null where nobody wants them. */
  notary: boolean | null
  profile: string
}): string[] {
  if (!has.mac) return ['A Mac: codesign and notarytool run nowhere else.']
  const out: string[] = []
  if (!has.tools) out.push('Xcode, or its command line tools: run `xcode-select --install`.')
  if (has.identity === null && has.identities.length === 0)
    out.push(
      'A "Developer ID Application" certificate, which only the Apple developer account’s owner can make: ' +
        'Xcode → Settings → Accounts → Manage Certificates → + → Developer ID Application. ' +
        'An "Apple Development" one runs only on this account’s own Macs.',
    )
  if (has.identity === null && has.identities.length > 1)
    out.push(`Which certificate, with --identity: ${has.identities.join(', ')}.`)
  if (has.notary === false)
    out.push(
      `Notary credentials named ${has.profile}: run \`xcrun notarytool store-credentials ${has.profile}\`, ` +
        'with an App Store Connect API key or an app-specific password.',
    )
  return out
}

/** How one thing is signed. `entitlements`: a file, none, or what it has already. */
export function signArgs(
  identity: string,
  path: string,
  entitlements: { file: string } | 'none' | 'keep',
): string[] {
  return [
    '--force',
    '--options',
    'runtime',
    // Apple's own clock, which notarising wants; a signature of nobody's has none.
    identity === '-' ? '--timestamp=none' : '--timestamp',
    '--sign',
    identity,
    ...(entitlements === 'keep'
      ? ['--preserve-metadata=entitlements']
      : entitlements === 'none'
        ? []
        : ['--entitlements', entitlements.file]),
    path,
  ]
}

/** The code inside an app that is not Tade's folder, the deepest first. */
function nested(app: string): string[] {
  const found: string[] = []
  const walk = (dir: string): void => {
    for (const one of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, one.name)
      if (one.name.endsWith('.dylib')) found.push(path)
      // A folder of Tade's is signed already, binary by binary.
      if (!one.isDirectory() || existsSync(join(path, 'bundle.json'))) continue
      walk(path)
      if (/\.(framework|appex|xpc|app)$/.test(one.name)) found.push(path)
    }
  }
  walk(join(app, 'Contents'))
  return found
}

/** The folders `bundle.ts` made at a path: itself, or those in an app, which has one a processor. */
function foldersIn(path: string): string[] {
  if (existsSync(join(path, 'bundle.json'))) return [path]
  const resources = join(path, 'Contents/Resources')
  if (!existsSync(resources)) return []
  return readdirSync(resources)
    .map((one) => join(resources, one))
    .filter((one) => existsSync(join(one, 'bundle.json')))
}

/** An entitlements file allowing these and nothing else. */
export function plistOf(keys: readonly string[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0"><dict>',
    ...keys.map((key) => `  <key>${key}</key><true/>`),
    '</dict></plist>',
    '',
  ].join('\n')
}

const run = (command: string, args: string[]): void => {
  execFileSync(command, args, { stdio: ['ignore', 'inherit', 'inherit'] })
}

/** What is wrong with how `path` is signed, or null. */
function wrongWith(path: string): string | null {
  const check = spawnSync('codesign', ['--verify', '--strict', path], { encoding: 'utf8' })
  if (check.status !== 0) return check.stderr.trim()
  const how = spawnSync('codesign', ['-dv', '--entitlements', '-', path], { encoding: 'utf8' })
  const said = how.stdout + how.stderr
  if (!/flags=0x[0-9a-f]+\([^)]*runtime/.test(said))
    return `${path} is not signed with the hardened runtime`
  if (said.includes('get-task-allow'))
    return `${path} is signed for debugging (get-task-allow): Apple will not notarise it`
  return null
}

/** Sign what is at `path`, inside out, and say what was signed. Throws where anything is wrong. */
export function sign(path: string, identity: string, appEntitlements: string | null): string[] {
  const folders = foldersIn(path)
  if (folders.length === 0) throw new Error(`no Tade folder at ${path}, or in the app there`)
  const signed: string[] = []
  const one = (at: string, entitlements: Parameters<typeof signArgs>[2]) => {
    execFileSync('codesign', signArgs(identity, at, entitlements), { stdio: 'pipe' })
    signed.push(at)
  }
  const scratch = mkdtempSync(join(tmpdir(), 'tade-sign-'))
  try {
    for (const folder of folders) {
      const { entitlements } = JSON.parse(
        readFileSync(join(folder, 'bundle.json'), 'utf8'),
      ) as Bundle
      for (const binary of binariesIn(folder)) {
        const keys = entitlements[binary]
        const file = join(scratch, 'entitlements.plist')
        if (keys !== undefined) writeFileSync(file, plistOf(keys))
        one(join(folder, binary), keys === undefined ? 'none' : { file })
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  if (!folders.includes(path)) {
    for (const at of nested(path)) one(at, 'keep')
    one(path, appEntitlements === null ? 'keep' : { file: appEntitlements })
  }
  const wrong = signed.map(wrongWith).filter((each) => each !== null)
  if (wrong.length > 0) throw new Error(wrong.join('\n'))
  return signed
}

/** Apple's look at it, waited for, and its answer kept with the app. */
function notarise(path: string, profile: string): void {
  const scratch = mkdtempSync(join(tmpdir(), 'tade-notary-'))
  try {
    const zip = join(scratch, 'tade.zip')
    run('ditto', ['-c', '-k', '--keepParent', path, zip])
    // Its exit says the asking worked, not what the answer was.
    const said = execFileSync(
      'xcrun',
      [
        'notarytool',
        'submit',
        zip,
        '--keychain-profile',
        profile,
        '--wait',
        '--output-format',
        'json',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
    )
    const answer = JSON.parse(said) as { id?: string; status?: string }
    if (answer.status !== 'Accepted')
      throw new Error(
        `Apple did not notarise it (${answer.status}): \`xcrun notarytool log ${answer.id} --keychain-profile ${profile}\` says why`,
      )
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  // Only an app has somewhere to keep the answer; a folder is asked about online.
  if (path.endsWith('.app')) run('xcrun', ['stapler', 'staple', path])
}

function main(args: string[]): number {
  const given = (name: string): string | null => {
    const at = args.indexOf(name)
    return at === -1 ? null : (args[at + 1] ?? null)
  }
  const valued = ['--identity', '--profile', '--entitlements']
  const path = args.find((one, at) => !one.startsWith('--') && !valued.includes(args[at - 1] ?? ''))
  const ask = args.includes('--missing')
  const send = args.includes('--notarise')
  const profile = given('--profile') ?? PROFILE
  const mac = process.platform === 'darwin'
  const tools = mac && spawnSync('xcode-select', ['-p']).status === 0
  const identities = mac
    ? developerIds(
        spawnSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' })
          .stdout,
      )
    : []
  const notary =
    tools && (send || ask)
      ? spawnSync('xcrun', ['notarytool', 'history', '--keychain-profile', profile]).status === 0
      : null
  const identity = given('--identity')
  const wanted = missing({ mac, tools, identities, identity, notary, profile })
  if (wanted.length > 0) {
    process.stderr.write(
      `Missing, and nothing was signed:\n${wanted.map((w) => `- ${w}\n`).join('')}`,
    )
    return 1
  }
  if (ask) {
    process.stdout.write('Nothing is missing.\n')
    return 0
  }
  if (path === undefined) {
    process.stderr.write('Say what to sign: a folder `pnpm run bundle` made, or the app.\n')
    return 2
  }
  const at = resolve(path)
  const signed = sign(at, identity ?? (identities[0] as string), given('--entitlements'))
  process.stdout.write(`Signed and checked: ${signed.length}\n`)
  if (send) {
    notarise(at, profile)
    process.stdout.write('Notarised.\n')
  }
  return 0
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main(process.argv.slice(2))
